import type { Config } from "@/types/config/config"
import type { TransNode } from "@/types/dom"
import {
  BLOCK_ATTRIBUTE,
  INLINE_ATTRIBUTE,
  PARAGRAPH_ATTRIBUTE,
  WALKED_ATTRIBUTE,
} from "@/utils/constants/dom-labels"
import { DEFAULT_WALK_BUDGET_MS, yieldToMain } from "@/utils/scheduler"
import {
  hasDirectProse,
  isDontWalkIntoAndDontTranslateAsChildElement,
  isForceBlockTagElement,
  isHTMLElement,
  isShallowBlockHTMLElement,
  isShallowInlineHTMLElement,
  isSiteRuleForceBlockNodeElement,
  isSiteRuleForceInlineNodeElement,
  isTextNode,
  isTranslatedWrapperNode,
  isWalkBlockedElement,
  isWithinIncludeScope,
  setNaturalTransNodeKind,
} from "./filter"
import { prepareLatexmlTextBoxes } from "./latexml-text-box"

const NON_NEWLINE_WHITESPACE_RE = /[^\S\n]/

export interface ExtractTextContentOptions {
  /**
   * Consulted for every element AFTER the translated-wrapper guard and BEFORE
   * the dont-walk guard. Returning a string substitutes it for the element's
   * whole subtree (the inline-atom placeholder); `undefined` means "extract
   * normally". The position is load-bearing: earlier and clones inside our own
   * wrappers would be re-tokenized, later and a `<math>` (a dont-walk tag) has
   * already collapsed to "".
   */
  replaceElement?: (element: HTMLElement) => string | undefined
}

export function extractTextContent(
  node: TransNode,
  config: Config,
  options: ExtractTextContentOptions = {},
): string {
  if (isTextNode(node)) {
    const text = node.textContent ?? ""
    const trimmed = text.trim()
    if (trimmed === "") return " "
    const leadingWs = text.slice(0, text.length - text.trimStart().length)
    const trailingWs = text.slice(text.trimEnd().length)
    const hasLeading = NON_NEWLINE_WHITESPACE_RE.test(leadingWs)
    const hasTrailing = NON_NEWLINE_WHITESPACE_RE.test(trailingWs)
    return (hasLeading ? " " : "") + trimmed + (hasTrailing ? " " : "")
  }

  // Handle <br> elements as line breaks
  if (isHTMLElement(node) && node.tagName === "BR") {
    return "\n"
  }

  // We already don't walk and label the element which isDontWalkIntoElement
  // for the parent element we already walk and label, if we have a notranslate element inside this parent element,
  // we should extract the text content of the parent.
  // see this issue: https://github.com/mengxi-ream/read-frog/issues/249
  // if (isDontWalkIntoButTranslateAsChildElement(node)) {
  //   return ''
  // }

  // Extension-injected translation wrappers must never feed back into the
  // source text (issue #1831 retranslation storm). Host `notranslate` elements
  // stay included per issue #249 above — only our own wrappers are skipped.
  if (isTranslatedWrapperNode(node)) {
    return ""
  }

  const replacement = options.replaceElement?.(node)
  if (replacement !== undefined) {
    return replacement
  }

  if (isDontWalkIntoAndDontTranslateAsChildElement(node, config)) {
    return ""
  }

  const childNodes = [...node.childNodes]
  return childNodes.reduce((text: string, child: Node): string => {
    // TODO: support SVGElement in the future
    if (isTextNode(child) || isHTMLElement(child)) {
      return text + extractTextContent(child, config, options)
    }
    return text
  }, "")
}

export interface WalkResult {
  forceBlock: boolean
  isInlineNode: boolean
  /** A block node laid out in its parent's line, see `isInlineBlockContainer`. */
  isInlineBlockCard: boolean
}

export interface WalkCallbacks {
  /** Invoked for each element the walk refuses to descend into. */
  onBlockedElement?: (element: HTMLElement) => void
}

export interface ChunkedWalkOptions extends WalkCallbacks {
  budgetMs?: number
  /** Checked at every slice boundary; returning false aborts the walk. */
  shouldContinue?: () => boolean
}

const SKIPPED_WALK_RESULT: WalkResult = {
  forceBlock: false,
  isInlineNode: false,
  isInlineBlockCard: false,
}

/**
 * Makes an inline-block child a block node because it shares a row with cards:
 * one with a single text (no description, say) is a card too. As inline, its
 * translation would land beside it and push the next cards out of the row.
 */
function labelAsCard(child: HTMLElement, config: Config): boolean {
  if (
    window.getComputedStyle(child).display !== "inline-block" ||
    isSiteRuleForceInlineNodeElement(child, config)
  ) {
    return false
  }
  child.removeAttribute(INLINE_ATTRIBUTE)
  child.setAttribute(BLOCK_ATTRIBUTE, "")
  return true
}

/**
 * Recursive generator holding the single copy of the labeling logic. Each
 * `yield` (one per element, BEFORE any attribute write) is a potential pause
 * point for the chunked driver; `yield*` delegation preserves the post-order
 * dataflow (a parent's paragraph label depends on every child's isInlineNode,
 * and forceBlock propagates child → parent).
 *
 * Precondition: `element` already passed the blocked check.
 */
function* walkNode(
  element: HTMLElement,
  walkId: string,
  config: Config,
  callbacks: WalkCallbacks,
  isBesideProse?: boolean,
): Generator<void, WalkResult> {
  yield

  element.setAttribute(WALKED_ATTRIBUTE, walkId)

  if (element.shadowRoot) {
    // Snapshot the live HTMLCollection: the chunked driver yields between
    // elements, and a page mutation during a pause could otherwise shift the
    // collection and skip an unvisited sibling (which no mutation record would
    // repair: a record names only the nodes added or removed, and only added
    // nodes are walked again).
    for (const child of [...element.shadowRoot.children]) {
      if (!isHTMLElement(child)) continue
      if (isWalkBlockedElement(child, config)) {
        callbacks.onBlockedElement?.(child)
        continue
      }
      yield* walkNode(child, walkId, config, callbacks)
    }
  }

  const isChildBesideProse = hasDirectProse(element)
  let hasText = false
  let hasInlineBlockCard = false
  let inlineChildren: HTMLElement[] = []
  let forceBlock = false

  for (const child of [...element.childNodes]) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (child.textContent?.trim()) {
        hasText = true
      }
      continue
    }

    if (isHTMLElement(child)) {
      // Evaluate the blocked predicate once per child, here — the recursive
      // call's precondition replaces the old duplicate entry re-check.
      if (isWalkBlockedElement(child, config)) {
        callbacks.onBlockedElement?.(child)
        continue
      }

      const result = yield* walkNode(child, walkId, config, callbacks, isChildBesideProse)

      forceBlock = forceBlock || result.forceBlock

      if (result.isInlineNode) {
        inlineChildren.push(child)
      }
      hasInlineBlockCard ||= result.isInlineBlockCard
    }
  }

  if (hasInlineBlockCard) {
    inlineChildren = inlineChildren.filter((child) => !labelAsCard(child, config))
  }

  // The document root must never become a paragraph unit. Walks now start at
  // documentElement (#1991), and an inline-level child beside <body> — any
  // unstyled custom element or stray text node injected under <html> defaults
  // to display:inline — would otherwise label <html> itself as ONE paragraph.
  // That collapses the whole document into a single observed unit: viewport
  // gating dies (<html> always intersects), and the translated-region guard's
  // querySelector becomes a document-wide match that can silently skip the
  // entire page. Element-level injections still translate via their own
  // paragraph labels; only bare text nodes directly under <html> (impossible
  // to author in HTML, script-only) are left untranslated.
  if (
    (hasText || inlineChildren.length > 0) &&
    element !== element.ownerDocument.documentElement &&
    isWithinIncludeScope(element, config)
  ) {
    element.setAttribute(PARAGRAPH_ATTRIBUTE, "")
  }

  // force block will force the current and ancestor elements to be block node
  forceBlock = forceBlock || isForceBlockTagElement(element, config)

  if (element.textContent?.trim() === "" && !forceBlock) {
    setNaturalTransNodeKind(element, "none")
    return SKIPPED_WALK_RESULT
  }

  // One computed-style resolution feeds both shallow-shape checks (was up to
  // four separate getComputedStyle calls per element, #1881).
  const computedStyle = window.getComputedStyle(element)
  const naturalBlockNode =
    forceBlock || isShallowBlockHTMLElement(element, computedStyle, config, isBesideProse)
  const naturalInlineNode =
    !naturalBlockNode && isShallowInlineHTMLElement(element, computedStyle, config, isBesideProse)
  // The natural kind decides how translations are laid out, and a card still
  // sits in a line with its neighbors: as "block" it would put their
  // translations on a new line and push the next cards out of the row.
  const isInlineBlockCard =
    naturalBlockNode && !forceBlock && computedStyle.display === "inline-block"
  setNaturalTransNodeKind(
    element,
    isInlineBlockCard || naturalInlineNode ? "inline" : naturalBlockNode ? "block" : "none",
  )

  const siteRuleForceBlockNode = isSiteRuleForceBlockNodeElement(element, config)
  const siteRuleForceInlineNode =
    !forceBlock && !siteRuleForceBlockNode && isSiteRuleForceInlineNodeElement(element, config)
  const isBlockNode =
    forceBlock || siteRuleForceBlockNode || (!siteRuleForceInlineNode && naturalBlockNode)
  const isInlineNode = !isBlockNode && (siteRuleForceInlineNode || naturalInlineNode)

  if (isBlockNode) {
    element.setAttribute(BLOCK_ATTRIBUTE, "")
  } else if (isInlineNode) {
    element.setAttribute(INLINE_ATTRIBUTE, "")
  }

  return {
    forceBlock,
    isInlineNode,
    isInlineBlockCard: isInlineBlockCard && isBlockNode,
  }
}

export function walkAndLabelElement(
  element: HTMLElement,
  walkId: string,
  config: Config,
  callbacks: WalkCallbacks = {},
): WalkResult {
  prepareLatexmlTextBoxes(element, config)
  if (isWalkBlockedElement(element, config)) {
    callbacks.onBlockedElement?.(element)
    return SKIPPED_WALK_RESULT
  }

  const iterator = walkNode(element, walkId, config, callbacks)
  let step = iterator.next()
  while (!step.done) {
    step = iterator.next()
  }
  return step.value
}

/**
 * Time-sliced variant of walkAndLabelElement: labels identically, but yields
 * to the main thread whenever a slice's budget is spent so input and
 * rendering stay responsive on huge pages (#1881). Returns `null` when
 * aborted via `shouldContinue`. The generator suspends at element ENTRY
 * (before any attribute write), so an abort never leaves a half-labeled
 * element — the frontier element is simply unwalked.
 */
export async function walkAndLabelElementChunked(
  element: HTMLElement,
  walkId: string,
  config: Config,
  options: ChunkedWalkOptions = {},
): Promise<WalkResult | null> {
  const { budgetMs = DEFAULT_WALK_BUDGET_MS, shouldContinue = () => true, ...callbacks } = options

  if (!shouldContinue()) return null
  prepareLatexmlTextBoxes(element, config)
  if (isWalkBlockedElement(element, config)) {
    callbacks.onBlockedElement?.(element)
    return SKIPPED_WALK_RESULT
  }

  const iterator = walkNode(element, walkId, config, callbacks)
  let deadline = performance.now() + budgetMs
  let step = iterator.next()
  while (!step.done) {
    if (performance.now() >= deadline) {
      await yieldToMain()
      if (!shouldContinue()) return null
      deadline = performance.now() + budgetMs
    }
    step = iterator.next()
  }
  return step.value
}

/**
 * Text counts as prose only when it contains a letter. Deliberately NARROWER
 * than the `.trim()` test walkNode itself uses above: a stray "·", "|", "—" or
 * a bare "2026-08-17" sitting between two block children is not text a reader
 * would miss, and treating it as prose would forfeit viewport gating on
 * exactly the flat containers #1881 was about. `\p{L}` covers Han/Hiragana/
 * Hangul and subsumes isNumericContent, whose /^[\d\s,.-]+$/ admits no letter.
 */
const OWN_PROSE_RE = /\p{L}/u

/**
 * Giant-paragraph split guard — the CONTENT counterpart to
 * `canSplitParagraphIntoDescendants`, which guards paragraph STRUCTURE.
 *
 * Splitting a giant observes its descendant paragraphs INSIDE what is really
 * one translation unit. That is free on docs.docker.com (a 203k-px <article>
 * whose own direct text is ZERO chars) and catastrophic on a Blogger post body
 * or paulgraham.com (a flat <br>-delimited container whose only labeled
 * descendants are inline <i>/<span>/<a> fragments — 8% and 1.1% of the article
 * respectively; the rest is bare text nodes that belong to no observed unit
 * and are never enqueued, while the <i> gets its own translation inserted
 * mid-sentence).
 *
 * Only DIRECT text children can be stranded. By the labeling rule above, any
 * element with a non-whitespace direct text child is itself labeled a
 * paragraph, so every deeper text node already lies inside one of the chosen
 * units. One loop over childNodes is therefore complete — and structurally
 * blind to <script>, <style>, <pre>, hidden subtrees and our own translation
 * wrappers, none of which can be a bare Text child.
 *
 * The refusal additionally requires a child that ends a run
 * (`endsParagraphRun`), i.e. that translateWalkedElement will really take its
 * run path and re-segment the container. Without one it takes the single-node
 * path and the whole giant ships as ONE request — a single node is never split
 * by length. Note this is the MIRROR-OPPOSITE precondition to the pre-wrap
 * clause in `canSplitParagraphIntoDescendants`, which refuses only when no
 * descendant ends a run; the two refusal domains are disjoint by construction.
 */
export function canSplitGiantWithoutStrandingOwnText(
  element: HTMLElement,
  config: Config,
  walkId: string,
): boolean {
  let hasOwnProse = false
  let hasRunEndingChild = false

  for (const child of element.childNodes) {
    // nodeType directly, matching walkNode above — this predicate runs inside
    // the observation gate, where the filter module may be stubbed out.
    if (child.nodeType === Node.TEXT_NODE) {
      if (!hasOwnProse && OWN_PROSE_RE.test(child.textContent ?? "")) {
        hasOwnProse = true
      }
      continue
    }
    if (!hasRunEndingChild && endsParagraphRun(child, config, walkId)) {
      hasRunEndingChild = true
    }
    if (hasOwnProse && hasRunEndingChild) return false
  }

  return !(hasOwnProse && hasRunEndingChild)
}

/**
 * Whether `child` ends a run of its paragraph's inline nodes, so
 * translateWalkedElement translates it on its own: a block node, or, in
 * translationOnly mode, a <button> this walk entered or an element holding one.
 * A walked button need not be a block: in a line of text
 * `isForceBlockTagElement` stops its tag from forcing one, as does a site rule
 * that takes BUTTON out of `forceBlockTags`, and its display decides.
 * translationOnly rebuilds a run from the provider's reply, and a reply that
 * moves the button (a Jira @mention put first in Japanese) cannot be lined up
 * with the live one again: the page would get a copy without its listeners, or
 * one button would get another's label.
 * A button the walk did not enter (excluded, hidden, notranslate) stays in its
 * run, as it always has. Bilingual mode leaves the source nodes alone, so the
 * button stays in its sentence there.
 *
 * Uses no filter-module helpers (raw DOM reads only): the observation gate
 * calls it while the filter module may be stubbed out.
 */
export function endsParagraphRun(
  child: Node,
  config: Config,
  walkId: string,
): child is HTMLElement {
  if (child.nodeType !== Node.ELEMENT_NODE) return false
  const element = child as HTMLElement
  if (element.hasAttribute(BLOCK_ATTRIBUTE)) return true
  if (config.pageTranslation.mode !== "translationOnly") return false
  const buttons = element.tagName === "BUTTON" ? [element] : element.querySelectorAll("button")
  return [...buttons].some((button) => button.getAttribute(WALKED_ATTRIBUTE) === walkId)
}
