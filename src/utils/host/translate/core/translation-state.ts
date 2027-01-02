import type { DirectionAround } from "../translation-attributes"
import {
  MARK_ATTRIBUTES,
  SPINNER_CLASS,
  TRANSLATION_ERROR_CONTAINER_CLASS,
} from "../../../constants/dom-labels"
import { isTranslatedWrapperNode } from "../../dom/filter"

export interface TextSplitRecord {
  source: Text
  parent: Node
  originalValue: string
  createdTails: Text[]
  sourceValueAfterSplit: string
  tailValuesAfterSplit: string[]
}

export interface VirtualParagraphSourceSnapshot {
  source: Text | HTMLElement
  parent: Node | null
  value: string
}

interface VirtualParagraphWrapperPlacement {
  parent: Node
  previousSibling: ChildNode | null
  nextSibling: ChildNode | null
}

export interface VirtualParagraphGroup {
  id: string
  walkId: string
  status: "active" | "disposing" | "disposed"
  layoutSource: HTMLElement
  wrappers: Set<HTMLElement>
  splitRecords: TextSplitRecord[]
  sourceSnapshots: VirtualParagraphSourceSnapshot[]
  sourceTextContent: string
  wrapperPlacements: Map<HTMLElement, VirtualParagraphWrapperPlacement>
}

export interface BilingualTranslationState {
  layoutSource: HTMLElement
  sourceTextContent: string
  status: "active" | "disposed"
  walkId: string
  wrapper: HTMLElement | null
  // Expected wrapper.textContent right after the translated node is appended.
  // null during construction and for error-UI wrappers — in-wrapper mutation
  // records then stay classified self-inflicted (#1831). Set only on the
  // successful-insertion path; a later divergence means the SITE rewrote our
  // wrapper content (truncation scripts, normalizers) and the translation must
  // be repaired instead of silently staying corrupted (#1918).
  wrapperTextContent: string | null
}

// State management for translation operations
export const translatingNodes = new WeakSet<ChildNode>()
// Original ChildNode objects a translationOnly wrapper displaced, keyed by that
// wrapper. Restore re-inserts these SAME node objects at the wrapper's position
// (node-identity restore) — never an ancestor innerHTML rewrite, which destroys
// framework-owned node identity and untouched sibling content (#1846).
// WeakMap so a wrapper deleted by the site (SPA re-renders) releases its
// retained originals instead of pinning them for the page's lifetime.
const translationOnlyOriginalNodes = new WeakMap<HTMLElement, ChildNode[]>()

// The translationOnly wrappers this content runtime has made, from when each is made: a
// wrapper holds a spinner, then for the length of a DOM batch the translation beside the
// nodes it is about to displace, then the translation alone. What a wrapper holds does
// not tell these from the wrappers a content runtime that is gone left on the page.
const translationOnlyWrappers = new WeakSet<HTMLElement>()

export function registerTranslationOnlyWrapper(wrapper: HTMLElement): void {
  translationOnlyWrappers.add(wrapper)
}

export function isOwnTranslationOnlyWrapper(wrapper: HTMLElement): boolean {
  return translationOnlyWrappers.has(wrapper) || translationOnlyOriginalNodes.has(wrapper)
}

export function registerTranslationOnlyOriginals(wrapper: HTMLElement, nodes: ChildNode[]): void {
  translationOnlyOriginalNodes.set(wrapper, nodes)
}

export function getTranslationOnlyOriginals(
  wrapper: HTMLElement,
): readonly ChildNode[] | undefined {
  return translationOnlyOriginalNodes.get(wrapper)
}

export function takeTranslationOnlyOriginals(wrapper: HTMLElement): ChildNode[] | undefined {
  const nodes = translationOnlyOriginalNodes.get(wrapper)
  if (nodes) translationOnlyOriginalNodes.delete(wrapper)
  return nodes
}

// ---- In-place text swap state (translationOnly preferred strategy) ----
// A successful swap leaves NO wrapper in the DOM: the site's own text nodes
// hold the translated values. The anchor element (the swapped run's parent)
// carries TRANSLATION_ONLY_ATTRIBUTE as the queryable handle and this WeakMap
// holds the restore payload.

export interface TranslationOnlySwapItem {
  node: Text
  originalValue: string
  translatedValue: string
}

// Human-visible attributes the provider translated (title, alt, …) — swapped
// on the source element alongside its text, restored with the same guard.
export interface TranslationOnlySwapAttributeItem {
  element: Element
  name: string
  originalValue: string | null
  translatedValue: string
}

export interface TranslationOnlySwapRecord {
  walkId: string
  // The run's top-level nodes: those the swap was made over, or, once the site
  // has replaced one, the anchor's text and element children as
  // adoptReplacedSwapNodes took them. Staleness is judged per record
  // against exactly these nodes — NEVER against an anchor-wide text aggregate,
  // which would couple the record to unrelated nested content (a descendant
  // anchor registering/unregistering, a sibling run's fallback displacement)
  // and produce permanent false staleness (adversarial-review finding).
  runNodes: ChildNode[]
  // Aggregate run text right after our swap wrote it; host deviation means
  // this run needs retranslation (expand/"show more" re-renders).
  expectedRunText: string
  items: TranslationOnlySwapItem[]
  attributeItems: TranslationOnlySwapAttributeItem[]
}

export interface TranslationOnlyAnchorState {
  anchor: HTMLElement
  // Attribute values before we touched the anchor, restored guardedly when the
  // last swap is undone.
  attributeAdjustments: { name: string; previousValue: string | null }[]
  // How the page's own text runs here. Kept, as the anchor's style says how the
  // translation does from the moment `dir` is set.
  directionAround?: DirectionAround
  swaps: TranslationOnlySwapRecord[]
  // Set only on a virtual-paragraph anchor: the Text cuts that turned the
  // container's blank-line paragraphs into per-unit runs. Rejoined when the
  // generation ends, AFTER its swaps are restored — restoreTextSplit compares
  // the rejoined value against the original, so translated text still in place
  // would make it refuse.
  splitRecords?: TextSplitRecord[]
  // Present from the moment a virtual-paragraph generation starts until a full
  // restore ends it, and bumped for each new one. Three jobs: the anchor must
  // not finalize mid-generation (units anchor their own records on descendants,
  // so `swaps` is legitimately empty in between); a unit's late provider
  // response can tell whether its generation is still the current one; and,
  // once the units have settled, this is the only durable sign that the
  // container is segmented at all — a generation whose units are whole
  // elements registers every record on a descendant and may cut nothing, so
  // neither `swaps` nor `splitRecords` can answer that question.
  virtualGeneration?: number
}

const translationOnlyAnchorStates = new WeakMap<HTMLElement, TranslationOnlyAnchorState>()

function collectRunText(node: Node, parts: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const data = (node as Text).data
    if (data.trim()) parts.push(data)
    return
  }
  if (!(node instanceof HTMLElement)) return
  if (isTranslatedWrapperNode(node)) return
  for (const child of node.childNodes) collectRunText(child, parts)
}

/** Aggregate comparable text of a swap record's run, in document order. */
export function collectTranslationOnlyRunText(runNodes: readonly ChildNode[]): string {
  const parts: string[] = []
  for (const node of runNodes) collectRunText(node, parts)
  return parts.join("")
}

export function refreshTranslationOnlySwapRecordExpectedText(
  record: TranslationOnlySwapRecord,
): void {
  record.expectedRunText = collectTranslationOnlyRunText(
    record.runNodes.filter((node) => node.isConnected),
  )
}

export function isTranslationOnlySwapRecordCurrent(record: TranslationOnlySwapRecord): boolean {
  if (record.runNodes.some((node) => !node.isConnected)) return false
  return collectTranslationOnlyRunText(record.runNodes) === record.expectedRunText
}

/**
 * Nearest ancestor anchor one of whose swapped runs the host changed — the
 * translationOnly counterpart of findStaleBilingualLayoutSource. Feeds the
 * same budgeted retranslation pipeline so expand/"show more" re-renders get
 * translated instead of staying in the source language.
 */
export function findStaleTranslationOnlyAnchor(node: Node): HTMLElement | undefined {
  let current = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement
  while (current) {
    const state = translationOnlyAnchorStates.get(current)
    if (
      state?.anchor.isConnected &&
      state.swaps.some((record) => !isTranslationOnlySwapRecordCurrent(record))
    ) {
      return current
    }
    current = current.parentElement
  }
  return undefined
}

/** A record every one of whose nodes the host disconnected: nothing restorable. */
export function isTranslationOnlySwapRecordDead(record: TranslationOnlySwapRecord): boolean {
  return (
    record.runNodes.every((node) => !node.isConnected) &&
    record.items.every((item) => !item.node.isConnected)
  )
}

export function swapRecordIntersectsNodes(
  record: TranslationOnlySwapRecord,
  nodes: readonly ChildNode[],
): boolean {
  const touches = (candidate: ChildNode) =>
    nodes.some(
      (node) =>
        node === candidate ||
        (node instanceof HTMLElement && node.contains(candidate)) ||
        (candidate instanceof HTMLElement && candidate.contains(node)),
    )
  return record.runNodes.some(touches) || record.items.some((item) => touches(item.node))
}

export function dropTranslationOnlySwapRecords(
  state: TranslationOnlyAnchorState,
  records: readonly TranslationOnlySwapRecord[],
): void {
  if (records.length === 0) return
  state.swaps = state.swaps.filter((record) => !records.includes(record))
}

export function getTranslationOnlyAnchorState(
  anchor: HTMLElement,
): TranslationOnlyAnchorState | undefined {
  return translationOnlyAnchorStates.get(anchor)
}

export function registerTranslationOnlyAnchorState(state: TranslationOnlyAnchorState): void {
  translationOnlyAnchorStates.set(state.anchor, state)
}

export function unregisterTranslationOnlyAnchorState(anchor: HTMLElement): void {
  translationOnlyAnchorStates.delete(anchor)
}

// Extension-written text-node values, so the mutation observer can classify
// characterData records from in-place swaps/restores as self-inflicted. Value
// comparison rather than membership: a later SITE write to the same node must
// still count as a host mutation.
const extensionDrivenCharacterData = new WeakMap<Node, string>()

export function markExtensionDrivenCharacterData(node: Node, writtenValue: string): void {
  extensionDrivenCharacterData.set(node, writtenValue)
}

export function wasCharacterDataChangeExtensionDriven(node: Node): boolean {
  const written = extensionDrivenCharacterData.get(node)
  return written !== undefined && written === (node as CharacterData).data
}

const virtualParagraphGroupsBySource = new WeakMap<HTMLElement, VirtualParagraphGroup>()
const virtualParagraphGroupsByWrapper = new WeakMap<HTMLElement, VirtualParagraphGroup>()
const bilingualTranslationsBySource = new WeakMap<HTMLElement, BilingualTranslationState>()
const bilingualTranslationsByWrapper = new WeakMap<HTMLElement, BilingualTranslationState>()
// Filtering can await storage before wrappers are inserted. Keep only that
// short-lived pre-insertion window enumerable so a global stop can cancel it.
const pendingVirtualParagraphGroups = new Set<VirtualParagraphGroup>()
const pendingBilingualTranslations = new Set<BilingualTranslationState>()

export function registerVirtualParagraphGroup(group: VirtualParagraphGroup): void {
  virtualParagraphGroupsBySource.set(group.layoutSource, group)
  pendingVirtualParagraphGroups.add(group)
  group.wrappers.forEach((wrapper) => virtualParagraphGroupsByWrapper.set(wrapper, group))
}

export function markVirtualParagraphGroupInserted(group: VirtualParagraphGroup): void {
  pendingVirtualParagraphGroups.delete(group)
  group.wrapperPlacements.clear()
  for (const wrapper of group.wrappers) {
    if (!wrapper.parentNode) continue
    group.wrapperPlacements.set(wrapper, {
      parent: wrapper.parentNode,
      previousSibling: wrapper.previousSibling,
      nextSibling: wrapper.nextSibling,
    })
  }
}

export function getPendingVirtualParagraphGroups(): VirtualParagraphGroup[] {
  return [...pendingVirtualParagraphGroups]
}

function collectHostText(
  layoutSource: HTMLElement,
  excludedWrappers: ReadonlySet<HTMLElement>,
): string {
  let text = ""
  const collect = (node: Node): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        text += (child as Text).data
      } else if (
        // Skip ALL extension translation wrappers, not only this state's own:
        // a descendant state's wrapper inside an ancestor source otherwise counts
        // as a host-text change and keeps the ancestor permanently stale (#1831).
        !excludedWrappers.has(child as HTMLElement) &&
        !isTranslatedWrapperNode(child)
      ) {
        collect(child)
      }
    }
  }
  collect(layoutSource)
  return text
}

const EMPTY_WRAPPER_SET: ReadonlySet<HTMLElement> = new Set()

// Removals we initiate must not be mistaken for host-page mutations by the
// page MutationObserver, while genuine site-driven removals of our wrappers
// must keep triggering retranslation (#1831). Membership is checked, never
// consumed — duplicate observers may deliver the same removal record.
const extensionDrivenRemovals = new WeakSet<Node>()

export function markExtensionDrivenNodeRemoval(node: Node): void {
  extensionDrivenRemovals.add(node)
}

export function wasNodeRemovedByExtension(node: Node): boolean {
  return extensionDrivenRemovals.has(node)
}

/**
 * Source-text snapshot that matches what collectHostText will see later.
 * Raw `layoutSource.textContent` would include descendant wrapper text and
 * make the staleness comparison asymmetric.
 */
export function collectSourceTextExcludingWrappers(layoutSource: HTMLElement): string {
  return collectHostText(layoutSource, EMPTY_WRAPPER_SET)
}

/** Whether a swapped text node still holds what the swap wrote: `restoreSwapRecord`'s test. */
export function holdsSwappedText(item: TranslationOnlySwapItem): boolean {
  return item.node.data.trim() === item.translatedValue.trim()
}

/** Adds the original value of every text node below `anchor` that still holds a swap of its. */
export function collectSwappedOriginals(anchor: Node, originals: Map<Node, string>): void {
  for (const record of translationOnlyAnchorStates.get(anchor as HTMLElement)?.swaps ?? []) {
    for (const item of record.items) {
      if (holdsSwappedText(item)) originals.set(item.node, item.originalValue)
    }
  }
}

/**
 * The host text of `layoutSource` as a retranslation finds it: a text node still holding a
 * translationOnly swap reads as its original, as the restore before the request puts it
 * back (`restoreSwapRecord`). Read as it stands, a swapped anchor gives our last
 * translation, which an LLM words differently each time.
 */
export function collectSourceTextBeforeSwaps(layoutSource: HTMLElement): string {
  const originals = new Map<Node, string>()
  let text = ""
  const collect = (node: Node): void => {
    collectSwappedOriginals(node, originals)
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        text += originals.get(child) ?? (child as Text).data
      } else if (!isTranslatedWrapperNode(child)) {
        collect(child)
      }
    }
  }
  collect(layoutSource)
  return text
}

/**
 * Whether `layoutSource` still shows a translation that finished: a bilingual wrapper with
 * the content it was given, a virtual group whose wrappers are all in place, or swaps whose
 * nodes still hold our text. A swapped node the site rewrote or replaced counts only if we
 * had left its value as it was, as with a live price inside a translated sentence: then
 * nothing of ours went with it.
 */
export function showsFinishedTranslation(layoutSource: HTMLElement): boolean {
  const bilingual = bilingualTranslationsBySource.get(layoutSource)
  if (bilingual) {
    return (
      bilingual.wrapper !== null &&
      bilingual.wrapper.isConnected &&
      bilingual.wrapperTextContent !== null &&
      bilingual.wrapper.textContent === bilingual.wrapperTextContent
    )
  }
  const group = virtualParagraphGroupsBySource.get(layoutSource)
  if (group) {
    return (
      group.status === "active" &&
      group.wrappers.size > 0 &&
      [...group.wrappers].every(
        (wrapper) =>
          wrapper.isConnected &&
          !wrapper.querySelector(`.${SPINNER_CLASS}, .${TRANSLATION_ERROR_CONTAINER_CLASS}`),
      )
    )
  }
  const anchor = translationOnlyAnchorStates.get(layoutSource)
  return (
    anchor !== undefined &&
    anchor.swaps.length > 0 &&
    anchor.swaps.every((record) =>
      record.items.every(
        (item) =>
          item.translatedValue === item.originalValue ||
          (item.node.isConnected && holdsSwappedText(item)),
      ),
    )
  )
}

export function registerBilingualTranslationState(state: BilingualTranslationState): void {
  bilingualTranslationsBySource.set(state.layoutSource, state)
  if (state.wrapper) bilingualTranslationsByWrapper.set(state.wrapper, state)
  else pendingBilingualTranslations.add(state)
}

export function attachBilingualTranslationWrapper(
  state: BilingualTranslationState,
  wrapper: HTMLElement,
): void {
  if (
    state.status !== "active" ||
    bilingualTranslationsBySource.get(state.layoutSource) !== state
  ) {
    return
  }
  pendingBilingualTranslations.delete(state)
  state.wrapper = wrapper
  bilingualTranslationsByWrapper.set(wrapper, state)
}

export function getPendingBilingualTranslationStates(): BilingualTranslationState[] {
  return [...pendingBilingualTranslations]
}

export function getBilingualTranslationStateForSource(
  source: HTMLElement,
): BilingualTranslationState | undefined {
  return bilingualTranslationsBySource.get(source)
}

export function getBilingualTranslationStateForWrapper(
  wrapper: HTMLElement,
): BilingualTranslationState | undefined {
  return bilingualTranslationsByWrapper.get(wrapper)
}

export function unregisterBilingualTranslationState(state: BilingualTranslationState): void {
  pendingBilingualTranslations.delete(state)
  if (bilingualTranslationsBySource.get(state.layoutSource) === state) {
    bilingualTranslationsBySource.delete(state.layoutSource)
  }
  if (state.wrapper && bilingualTranslationsByWrapper.get(state.wrapper) === state) {
    bilingualTranslationsByWrapper.delete(state.wrapper)
  }
  state.status = "disposed"
}

/**
 * Re-key a live state onto an identical copy of its layout source, after its
 * wrapper has been moved into that copy (see carryTranslationsAcrossRewrite).
 * The wrapper index needs no update: the wrapper object itself moved.
 */
export function rebindBilingualTranslationState(
  state: BilingualTranslationState,
  layoutSource: HTMLElement,
): void {
  if (bilingualTranslationsBySource.get(state.layoutSource) === state) {
    bilingualTranslationsBySource.delete(state.layoutSource)
  }
  state.layoutSource = layoutSource
  bilingualTranslationsBySource.set(layoutSource, state)
}

// Capitulation counter for wrapper-content fights (#1918): a site script that
// deterministically rewrites our wrapper content (NBSP normalizers, truncation
// scripts) would otherwise loop the budgeted retranslation forever — the
// budget bounds the RATE, never the duration. Keyed by layoutSource so the
// count survives state replacement across repairs; NOT reset on repair
// success, only on genuine host-content changes (a reset on repair would
// re-arm the infinite fight).
const wrapperTamperRepairCounts = new WeakMap<HTMLElement, number>()

/** Repair attempts before adopting the site's wrapper content as expected. */
export const MAX_WRAPPER_TAMPER_REPAIRS = 3

export function countWrapperTamperRepair(layoutSource: HTMLElement): number {
  const next = (wrapperTamperRepairCounts.get(layoutSource) ?? 0) + 1
  wrapperTamperRepairCounts.set(layoutSource, next)
  return next
}

export function resetWrapperTamperRepairs(layoutSource: HTMLElement): void {
  wrapperTamperRepairCounts.delete(layoutSource)
}

/**
 * True when the ONLY defect is that the wrapper's content diverged from the
 * post-insertion snapshot: registration, connectivity, containment and host
 * text are all intact. This is the signature of a site-side rewrite of our
 * wrapper content (#1918) — distinguishable from genuine host-content
 * changes, which must always retranslate (and reset the capitulation count).
 */
export function isBilingualWrapperContentTampered(state: BilingualTranslationState): boolean {
  return (
    state.status === "active" &&
    bilingualTranslationsBySource.get(state.layoutSource) === state &&
    state.layoutSource.isConnected &&
    state.wrapper !== null &&
    bilingualTranslationsByWrapper.get(state.wrapper) === state &&
    state.wrapper.isConnected &&
    state.layoutSource.contains(state.wrapper) &&
    state.wrapperTextContent !== null &&
    state.wrapper.textContent !== state.wrapperTextContent &&
    collectHostText(state.layoutSource, new Set([state.wrapper])) === state.sourceTextContent
  )
}

export function isBilingualTranslationStateCurrent(state: BilingualTranslationState): boolean {
  if (
    state.status !== "active" ||
    bilingualTranslationsBySource.get(state.layoutSource) !== state ||
    !state.layoutSource.isConnected
  ) {
    return false
  }

  if (state.wrapper === null) {
    return (
      pendingBilingualTranslations.has(state) &&
      collectHostText(state.layoutSource, new Set()) === state.sourceTextContent
    )
  }

  return (
    bilingualTranslationsByWrapper.get(state.wrapper) === state &&
    state.wrapper.isConnected &&
    state.layoutSource.contains(state.wrapper) &&
    collectHostText(state.layoutSource, new Set([state.wrapper])) === state.sourceTextContent &&
    // Wrapper-content integrity: a site rewriting text INSIDE our wrapper
    // (truncation scripts, normalizers) must read as stale so the budgeted
    // retranslation pipeline repairs it (#1918). Exact compare, consistent
    // with collectHostText/expectedRunText. Last conjunct: cheapest exit
    // paths first.
    (state.wrapperTextContent === null || state.wrapper.textContent === state.wrapperTextContent)
  )
}

/**
 * Nearest ancestor (or the node itself) registered as a bilingual layout source
 * or virtual paragraph group — regardless of whether that registration is still
 * current.
 *
 * A node ADDED inside a registered source is that source's business, never a
 * translation unit of its own: `observeTopLevelParagraphs` computes "top-level
 * paragraph" RELATIVE TO ITS WALK ROOT, so walking the addition promotes an
 * inline span to a unit and gives it a second wrapper inside the enclosing one
 * (#2185).
 *
 * Scope: this covers the childList route only. The attribute/reveal route
 * (`collectNewlyWalkableSubtrees` -> `observeTopLevelParagraphs(unblocked)`)
 * still creates a walk root inside a registered source, deliberately — the
 * duality below does NOT hold there, because `collectRawSource` drops
 * non-translatable children entirely, so revealing one changes what is
 * translatable WITHOUT changing `collectHostText`. The enclosing source stays
 * current, nothing would retranslate it, and skipping that walk would strand
 * revealed accordion / "show more" content permanently.
 *
 * The currency-independence is what makes refusing that walk safe. A registered
 * source is in exactly one of two states, and both are already handled:
 *  • current — `collectHostText` still equals its snapshot, so the addition
 *    brought no new host text (a hover decorator only re-parents existing Text);
 *  • stale — `findStaleBilingualLayoutSource` below resolves the SAME element
 *    from the SAME record in the same pass, so `retranslateChangedSource` is
 *    already scheduled for it under the #1831 budget.
 * There is no third case, so callers strand nothing by skipping the walk.
 *
 * `parentElement` only — this must NEVER cross a shadow host. `collectHostText`
 * is shadow-blind, so a source found across a host could not vouch for text
 * inside the shadow tree and that text would be skipped forever.
 * (`PageTranslationManager.isSourceWalkBlocked` crosses hosts on purpose; do
 * not copy its shape here.)
 */
export function findEnclosingBilingualLayoutSource(node: Node): HTMLElement | undefined {
  let current = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement
  while (current) {
    if (virtualParagraphGroupsBySource.has(current) || bilingualTranslationsBySource.has(current)) {
      return current
    }
    current = current.parentElement
  }
  return undefined
}

export function findStaleBilingualLayoutSource(node: Node): HTMLElement | undefined {
  let current = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement
  while (current) {
    const virtualGroup = virtualParagraphGroupsBySource.get(current)
    if (virtualGroup && !isVirtualParagraphGroupCurrent(virtualGroup)) return current

    const bilingualState = bilingualTranslationsBySource.get(current)
    if (bilingualState && !isBilingualTranslationStateCurrent(bilingualState)) return current
    current = current.parentElement
  }
  return undefined
}

export function registerVirtualParagraphWrapper(
  group: VirtualParagraphGroup,
  wrapper: HTMLElement,
): void {
  if (
    group.status !== "active" ||
    virtualParagraphGroupsBySource.get(group.layoutSource) !== group
  ) {
    return
  }
  group.wrappers.add(wrapper)
  virtualParagraphGroupsByWrapper.set(wrapper, group)
}

export function getVirtualParagraphGroupForSource(
  source: HTMLElement,
): VirtualParagraphGroup | undefined {
  return virtualParagraphGroupsBySource.get(source)
}

export function getVirtualParagraphGroupForWrapper(
  wrapper: HTMLElement,
): VirtualParagraphGroup | undefined {
  return virtualParagraphGroupsByWrapper.get(wrapper)
}

export function isVirtualParagraphGroupCurrent(
  group: VirtualParagraphGroup,
  wrapper?: HTMLElement,
): boolean {
  if (
    group.status !== "active" ||
    virtualParagraphGroupsBySource.get(group.layoutSource) !== group ||
    !group.layoutSource.isConnected
  ) {
    return false
  }

  if (collectHostText(group.layoutSource, group.wrappers) !== group.sourceTextContent) return false

  const splitRecordsBySource = new Map(
    group.splitRecords.map((record) => [record.source, record] as const),
  )
  for (const { source, parent, originalValue, createdTails } of group.splitRecords) {
    const fragments = [source, ...createdTails]
    // One forward sibling walk proves the fragments are in order. Indexing each
    // fragment in a fresh copy of `parent.childNodes` cost O(tails × children)
    // per check, and every unit and mutation record re-checks: a 50k-character
    // GameFAQs <pre> split into ~225 units froze the page for ~13 s.
    let cursor: ChildNode | null = null
    for (const fragment of fragments) {
      if (!fragment.isConnected || fragment.parentNode !== parent) return false
      cursor = cursor === null ? fragment : cursor.nextSibling
      while (cursor !== null && cursor !== fragment) cursor = cursor.nextSibling
      if (cursor === null) return false
    }
    if (fragments.map((fragment) => fragment.data).join("") !== originalValue) return false
  }

  for (const { source, parent, value } of group.sourceSnapshots) {
    if (source.parentNode !== parent || !source.isConnected) return false

    if (source.nodeType === Node.TEXT_NODE) {
      const splitRecord = splitRecordsBySource.get(source as Text)
      if (splitRecord) {
        if (splitRecord.originalValue !== value) return false
      } else if ((source as Text).data !== value) {
        return false
      }
    } else if (source.textContent !== value) {
      return false
    }
  }

  for (let index = 1; index < group.sourceSnapshots.length; index += 1) {
    const previous = group.sourceSnapshots[index - 1]!.source
    const current = group.sourceSnapshots[index]!.source
    if (!(previous.compareDocumentPosition(current) & 4)) return false
  }

  const isOwnedWrapper = (candidate: HTMLElement) => {
    const placement = group.wrapperPlacements.get(candidate)
    return (
      group.wrappers.has(candidate) &&
      virtualParagraphGroupsByWrapper.get(candidate) === group &&
      candidate.isConnected &&
      group.layoutSource.contains(candidate) &&
      placement !== undefined &&
      candidate.parentNode === placement.parent &&
      candidate.previousSibling === placement.previousSibling &&
      candidate.nextSibling === placement.nextSibling
    )
  }

  if (wrapper !== undefined) return isOwnedWrapper(wrapper)
  if (pendingVirtualParagraphGroups.has(group)) return true
  return group.wrappers.size > 0 && [...group.wrappers].every(isOwnedWrapper)
}

export function unregisterVirtualParagraphWrapper(
  group: VirtualParagraphGroup,
  wrapper: HTMLElement,
): void {
  if (virtualParagraphGroupsByWrapper.get(wrapper) === group) {
    virtualParagraphGroupsByWrapper.delete(wrapper)
  }
  group.wrappers.delete(wrapper)
  group.wrapperPlacements.delete(wrapper)
}

export function unregisterVirtualParagraphGroup(group: VirtualParagraphGroup): void {
  pendingVirtualParagraphGroups.delete(group)
  if (virtualParagraphGroupsBySource.get(group.layoutSource) === group) {
    virtualParagraphGroupsBySource.delete(group.layoutSource)
  }
  group.wrappers.forEach((wrapper) => {
    if (virtualParagraphGroupsByWrapper.get(wrapper) === group) {
      virtualParagraphGroupsByWrapper.delete(wrapper)
    }
  })
}

// Pre-compiled regex for better performance - removes all mark attributes
export const MARK_ATTRIBUTES_REGEX = new RegExp(
  `\\s*(?:${[...MARK_ATTRIBUTES].join("|")})(?:=['""][^'"]*['""]|=[^\\s>]*)?`,
  "g",
)
