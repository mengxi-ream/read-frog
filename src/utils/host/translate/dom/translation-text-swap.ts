import type { DirectionAround } from "../translation-attributes"
import type { Config } from "@/types/config/config"
import type { TransNode } from "@/types/dom"
import {
  ALIGN_START_ATTRIBUTE,
  CONTENT_WRAPPER_CLASS,
  TRANSLATION_ONLY_ATTRIBUTE,
} from "../../../constants/dom-labels"
import { isHTMLElement, isTextNode } from "../../dom/filter"
import {
  dropTranslationOnlySwapRecords,
  markExtensionDrivenCharacterData,
  refreshTranslationOnlySwapRecordExpectedText,
  registerTranslationOnlyAnchorState,
  swapRecordIntersectsNodes,
  type TranslationOnlyAnchorState,
  type TranslationOnlySwapAttributeItem,
  type TranslationOnlySwapItem,
  type TranslationOnlySwapRecord,
} from "../core/translation-state"
import { setTranslationDirAndLang } from "../translation-attributes"
import {
  TRANSLATABLE_ATTRIBUTE_NAMES,
  TRANSLATABLE_INPUT_VALUE_TYPES,
} from "./translation-html-attributes"

// All-or-nothing for now: a partially swapped paragraph mixes languages, and
// the detach-with-node-refs fallback is acceptable. Named so it can be relaxed
// once fallback-frequency data exists.
const IN_PLACE_SWAP_COVERAGE_THRESHOLD = 1

export interface TextSwapPair {
  node: Text
  translatedValue: string
}

export interface AttributeSwapPair {
  element: Element
  name: string
  translatedValue: string
}

export interface TextSwapPlan {
  pairs: TextSwapPair[]
  attributePairs: AttributeSwapPair[]
  coverage: number
}

export interface SourceTextSnapshotEntry {
  node: Text
  parent: Node | null
  value: string
}

function isSwapRelevantText(node: Node): node is Text {
  return isTextNode(node) && !!node.data.trim()
}

function isWrapperElement(node: Node): boolean {
  return isHTMLElement(node) && node.classList.contains(CONTENT_WRAPPER_CLASS)
}

/** An element ends a gap. Comments and our wrappers sit inside one without taking part. */
function isGapBoundary(node: Node): node is HTMLElement {
  return isHTMLElement(node) && !isWrapperElement(node)
}

/**
 * `node` and its text siblings up to the nearest element on each side: the nodes
 * partitionLevel puts in one gap, where they belong to one run. alignGap gives a run's gap
 * one translation, whole in its first node with the others blanked. The siblings can also
 * belong to another run, cut off at a blank line, so a caller keeps to its own run's nodes.
 */
export function collectGapTextNodes(node: Text): Text[] {
  const gap: Text[] = [node]
  for (
    let sibling = node.previousSibling;
    sibling && !isGapBoundary(sibling);
    sibling = sibling.previousSibling
  ) {
    if (isTextNode(sibling)) gap.unshift(sibling)
  }
  for (
    let sibling = node.nextSibling;
    sibling && !isGapBoundary(sibling);
    sibling = sibling.nextSibling
  ) {
    if (isTextNode(sibling)) gap.push(sibling)
  }
  return gap
}

function collectTextNodes(node: Node, into: Text[], isSwapped?: (node: Text) => boolean): void {
  if (isSwapRelevantText(node) || (isTextNode(node) && isSwapped?.(node))) {
    into.push(node)
    return
  }
  if (!isHTMLElement(node) || isWrapperElement(node)) return
  for (const child of node.childNodes) collectTextNodes(child, into, isSwapped)
}

/**
 * Source text nodes of a run, in document order, excluding wrapper subtrees. With
 * `isSwapped`, a text node a swap blanked still counts: alignGap moved its text into the
 * first node of its gap.
 */
export function collectSourceTextNodes(
  transNodes: readonly Node[],
  isSwapped?: (node: Text) => boolean,
): Text[] {
  const result: Text[] = []
  for (const node of transNodes) collectTextNodes(node, result, isSwapped)
  return result
}

/**
 * Snapshot the run's text nodes before the provider request so the response
 * handler can detect host mutations that happened while the request was in
 * flight (never swap against content the host has since rewritten).
 */
export function snapshotSourceTextNodes(
  transNodes: readonly TransNode[],
): SourceTextSnapshotEntry[] {
  return collectSourceTextNodes(transNodes).map((node) => ({
    node,
    parent: node.parentNode,
    value: node.data,
  }))
}

/**
 * The snapshot still describes the live DOM exactly: same text-node objects in
 * the same order under the same parents with the same values, and no new text
 * appeared inside the run.
 */
export function verifySourceSnapshot(
  transNodes: readonly TransNode[],
  snapshot: readonly SourceTextSnapshotEntry[],
): boolean {
  const connectedTransNodes = transNodes.filter((node) => node.isConnected)
  if (connectedTransNodes.length !== transNodes.length) return false
  const current = collectSourceTextNodes(transNodes)
  if (current.length !== snapshot.length) return false
  return snapshot.every(
    (entry, index) =>
      current[index] === entry.node &&
      entry.node.parentNode === entry.parent &&
      entry.node.data === entry.value,
  )
}

// Element identity attributes: pairing is positional, so when a provider
// legitimately reorders same-tag siblings (links for target grammar), these
// must still match pairwise or the plan would cross-bind text onto the wrong
// element (wrong link text on the wrong href). Mismatch -> fallback strategy.
const IDENTITY_ATTRIBUTES = ["href", "src", "id"]

interface AlignmentAccumulator {
  pairs: TextSwapPair[]
  attributePairs: AttributeSwapPair[]
  coveredChars: number
  totalChars: number
  orphanTargetText: boolean
  // Last document-ordered text pair, used to carry provider-inserted
  // whitespace separators between adjacent inline elements.
  lastTextPair: TextSwapPair | null
}

function partitionLevel(nodes: readonly Node[]): {
  sequence: (Element | Text[])[]
} {
  // A level is a sequence of elements with text-node "gaps" between them.
  // Whitespace-only text nodes stay in the gaps: the provider may emit one as
  // the only word separator between adjacent inline elements.
  const sequence: (Element | Text[])[] = []
  let gap: Text[] = []
  for (const node of nodes) {
    if (isGapBoundary(node)) {
      sequence.push(gap)
      gap = []
      sequence.push(node)
    } else if (isTextNode(node)) {
      gap.push(node)
    }
    // comments / wrappers don't participate
  }
  sequence.push(gap)
  return { sequence }
}

function alignGap(sourceGap: Text[], targetGap: Text[], acc: AlignmentAccumulator): void {
  const relevantSource = sourceGap.filter((node) => node.data.trim())
  const gapChars = relevantSource.reduce((sum, node) => sum + node.data.length, 0)
  acc.totalChars += gapChars

  const joinedTarget = targetGap.map((node) => node.data).join("")

  if (relevantSource.length === 0) {
    if (joinedTarget.trim()) {
      // Translated text with no source slot would be dropped silently — bail.
      acc.orphanTargetText = true
    } else if (joinedTarget.length > 0 && acc.lastTextPair) {
      // Provider inserted a pure-whitespace separator where the source had
      // none (adjacent inline elements in CJK markup translated to a
      // Latin-script target). Carry it on the preceding text so words don't
      // jam together ("ApplesOranges").
      if (!/\s$/.test(acc.lastTextPair.translatedValue)) {
        acc.lastTextPair.translatedValue += " "
      }
    }
    return
  }
  if (!joinedTarget) return // uncovered source text

  const pair: TextSwapPair = { node: relevantSource[0]!, translatedValue: joinedTarget }
  acc.pairs.push(pair)
  // Provider merged several source fragments: the first node carries the whole
  // translation, the rest are blanked (same parent, so visually identical).
  for (const extra of relevantSource.slice(1)) {
    acc.pairs.push({ node: extra, translatedValue: "" })
  }
  acc.lastTextPair = pair
  acc.coveredChars += gapChars
}

function alignLevel(
  sourceNodes: readonly Node[],
  targetNodes: readonly Node[],
  acc: AlignmentAccumulator,
): boolean {
  const source = partitionLevel(sourceNodes)
  const target = partitionLevel(targetNodes)

  const sourceElements = source.sequence.filter((item): item is Element => !Array.isArray(item))
  const targetElements = target.sequence.filter((item): item is Element => !Array.isArray(item))
  if (sourceElements.length !== targetElements.length) return false
  for (let i = 0; i < sourceElements.length; i++) {
    if (sourceElements[i]!.localName !== targetElements[i]!.localName) return false
    for (const name of IDENTITY_ATTRIBUTES) {
      if (sourceElements[i]!.getAttribute(name) !== targetElements[i]!.getAttribute(name)) {
        return false
      }
    }
  }

  // Both sequences strictly alternate gap, el, gap, el, ..., gap and element
  // counts are equal, so positions line up. Walk them interleaved in document
  // order so lastTextPair (the whitespace-separator carrier) is correct.
  for (let i = 0; i < source.sequence.length; i++) {
    const sourceItem = source.sequence[i]
    const targetItem = target.sequence[i]
    if (Array.isArray(sourceItem)) {
      alignGap(sourceItem, Array.isArray(targetItem) ? targetItem : [], acc)
      continue
    }
    const targetElement = targetItem as Element
    collectTranslatedAttributePairs(sourceItem!, targetElement, acc)
    if (!alignLevel([...sourceItem!.childNodes], [...targetElement.childNodes], acc)) {
      return false
    }
  }
  return true
}

function collectTranslatedAttributePairs(
  source: Element,
  target: Element,
  acc: AlignmentAccumulator,
): void {
  // Same attribute set the protection layer exposes to providers for
  // translation — anything narrower silently drops translated values.
  for (const name of TRANSLATABLE_ATTRIBUTE_NAMES) {
    const translatedValue = target.getAttribute(name)
    if (translatedValue !== null && translatedValue !== source.getAttribute(name)) {
      acc.attributePairs.push({ element: source, name, translatedValue })
    }
  }
  if (
    source.localName === "input" &&
    TRANSLATABLE_INPUT_VALUE_TYPES.has((source.getAttribute("type") ?? "").toLowerCase())
  ) {
    const translatedValue = target.getAttribute("value")
    if (translatedValue !== null && translatedValue !== source.getAttribute("value")) {
      acc.attributePairs.push({ element: source, name: "value", translatedValue })
    }
  }
}

/**
 * Pair the run's live source text nodes against the provider's translated
 * HTML. Returns null when the structures cannot be aligned confidently — the
 * caller then falls back to the detach-with-node-refs strategy.
 */
export function planInPlaceTextSwap(
  transNodes: readonly TransNode[],
  translatedHtml: string,
  ownerDoc: Document,
): TextSwapPlan | null {
  const sourceTextNodes = collectSourceTextNodes(transNodes)
  if (sourceTextNodes.length === 0) return null

  const template = ownerDoc.createElement("template")
  template.innerHTML = translatedHtml
  const targetNodes = [...template.content.childNodes]

  // Dominant trivial case: a single source text node takes the whole
  // translation as plain text, which also neutralizes hallucinated tags.
  if (sourceTextNodes.length === 1 && transNodes.every((node) => isTextNode(node))) {
    const translatedText = template.content.textContent ?? ""
    if (!translatedText.trim()) return null
    return {
      pairs: [{ node: sourceTextNodes[0]!, translatedValue: translatedText }],
      attributePairs: [],
      coverage: 1,
    }
  }

  const acc: AlignmentAccumulator = {
    pairs: [],
    attributePairs: [],
    coveredChars: 0,
    totalChars: 0,
    orphanTargetText: false,
    lastTextPair: null,
  }
  if (!alignLevel(transNodes, targetNodes, acc)) return null
  if (acc.orphanTargetText) return null
  if (acc.totalChars === 0) return null

  const coverage = acc.coveredChars / acc.totalChars
  if (coverage < IN_PLACE_SWAP_COVERAGE_THRESHOLD) return null
  return { pairs: acc.pairs, attributePairs: acc.attributePairs, coverage }
}

/**
 * Write the paired translated values into the site's own text nodes and
 * register the guarded-restore state on the anchor. An existing record for
 * the same run (a retranslation pass) is replaced, not appended.
 */
export function applyInPlaceTextSwap(
  plan: TextSwapPlan,
  runNodes: readonly TransNode[],
  anchor: HTMLElement,
  walkId: string,
  config: Config,
  getAnchorState: (anchor: HTMLElement) => TranslationOnlyAnchorState | undefined,
  directionAround: DirectionAround,
): void {
  const items: TranslationOnlySwapItem[] = []
  for (const { node, translatedValue } of plan.pairs) {
    items.push({ node, originalValue: node.data, translatedValue })
    markExtensionDrivenCharacterData(node, translatedValue)
    node.data = translatedValue
  }

  const attributeItems: TranslationOnlySwapAttributeItem[] = []
  for (const { element, name, translatedValue } of plan.attributePairs) {
    attributeItems.push({
      element,
      name,
      originalValue: element.getAttribute(name),
      translatedValue,
    })
    element.setAttribute(name, translatedValue)
  }

  const record: TranslationOnlySwapRecord = {
    walkId,
    runNodes: [...runNodes],
    expectedRunText: "",
    items,
    attributeItems,
  }
  refreshTranslationOnlySwapRecordExpectedText(record)

  const state = ensureTranslationOnlyAnchorState(anchor, config, getAnchorState, directionAround)
  // A retranslation pass replaces its run's previous record — appending would
  // leave a dead record whose stale references keep flagging the anchor as
  // host-changed.
  dropTranslationOnlySwapRecords(
    state,
    state.swaps.filter((existing) => swapRecordIntersectsNodes(existing, runNodes)),
  )
  state.swaps.push(record)
}

/**
 * The anchor state for `anchor`, marking and registering it on first use.
 *
 * Separate from `applyInPlaceTextSwap` so the virtual-paragraph path can claim
 * the anchor up front, when it cuts the container's Text nodes — the marker
 * has to exist from that moment for a page-wide cleanup to find the anchor,
 * even if every unit then fails before it ever swaps anything.
 */
export function ensureTranslationOnlyAnchorState(
  anchor: HTMLElement,
  config: Config,
  getAnchorState: (anchor: HTMLElement) => TranslationOnlyAnchorState | undefined,
  directionAround: DirectionAround,
): TranslationOnlyAnchorState {
  const existingState = getAnchorState(anchor)
  if (existingState) {
    // One text that is too long for its line moves the whole element, whichever comes first.
    if (directionAround.alignStart && !existingState.directionAround?.alignStart) {
      existingState.directionAround = directionAround
      anchor.setAttribute(ALIGN_START_ATTRIBUTE, "")
    }
    return existingState
  }

  const attributeAdjustments = [
    {
      name: TRANSLATION_ONLY_ATTRIBUTE,
      previousValue: anchor.getAttribute(TRANSLATION_ONLY_ATTRIBUTE),
    },
    { name: "dir", previousValue: anchor.getAttribute("dir") },
    { name: "lang", previousValue: anchor.getAttribute("lang") },
    { name: ALIGN_START_ATTRIBUTE, previousValue: anchor.getAttribute(ALIGN_START_ATTRIBUTE) },
  ]
  anchor.setAttribute(TRANSLATION_ONLY_ATTRIBUTE, "")
  setTranslationDirAndLang(anchor, config)
  if (directionAround.alignStart) anchor.setAttribute(ALIGN_START_ATTRIBUTE, "")
  const state: TranslationOnlyAnchorState = {
    anchor,
    attributeAdjustments,
    directionAround,
    swaps: [],
  }
  registerTranslationOnlyAnchorState(state)
  return state
}
