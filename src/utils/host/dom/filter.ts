import type { Config } from "@/types/config/config"
import type { TransNode } from "@/types/dom"
import type { TagSetFamily } from "@/utils/constants/dom-rules"
import {
  BLOCK_ATTRIBUTE,
  BLOCK_CONTENT_CLASS,
  CONTENT_WRAPPER_CLASS,
  INLINE_ATTRIBUTE,
  INLINE_CONTENT_CLASS,
  NOTRANSLATE_CLASS,
} from "@/utils/constants/dom-labels"
import { DEFAULT_TAG_SETS } from "@/utils/constants/dom-rules"
import { getDocumentSiteRule } from "@/utils/site-rules/effective"

const ICON_FONT_FAMILY_NAMES = ["material icons", "material symbols", "font awesome"]

// Ligature icon fonts store glyph names such as `keyboard_return` in text nodes.
// Translating those names breaks the glyph lookup and exposes the translated text.
function usesIconFont(fontFamily: string): boolean {
  // Only the primary family indicates how the element is intended to render;
  // an icon font appearing later as a fallback is not enough to exclude real text.
  const [primaryFamily = ""] = fontFamily.split(",")
  const normalizedFamily = primaryFamily
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .toLowerCase()
  return (
    normalizedFamily === "google symbols" ||
    normalizedFamily === "fontawesome" ||
    ICON_FONT_FAMILY_NAMES.some(
      (name) => normalizedFamily === name || normalizedFamily.startsWith(`${name} `),
    )
  )
}

export function isEditable(element: HTMLElement): boolean {
  const tag = element.tagName
  if (tag === "INPUT" || tag === "TEXTAREA") return true
  if (element.isContentEditable) return true
  return false
}

// shallow means the labels of the children are not taken into account: walkNode
// makes an inline node a block node when a forced block is somewhere inside it
export function isShallowInlineTransNode(node: Node, config?: Config): boolean {
  if (isTextNode(node) && node.textContent?.trim()) {
    return true
  } else if (isHTMLElement(node)) {
    return isShallowInlineHTMLElement(node, undefined, config)
  }
  return false
}

// treat large floating letter on some news websites as inline node
// for example: https://www.economist.com/business/2025/08/21/china-is-quietly-upstaging-america-with-its-open-models
function isLargeInitialFloatingLetter(
  element: HTMLElement,
  computedStyle: CSSStyleDeclaration = window.getComputedStyle(element),
  config?: Config,
): boolean {
  return (
    computedStyle.float === "left" &&
    !!element.nextSibling &&
    isShallowInlineTransNode(element.nextSibling, config)
  )
}

function isInlineDisplay(display: string): boolean {
  const normalizedDisplay = display.trim().toLowerCase()

  if (!normalizedDisplay) {
    return false
  }

  if (normalizedDisplay.startsWith("inline")) {
    return true
  }

  return ["ruby", "ruby-base", "ruby-text", "ruby-base-container", "ruby-text-container"].includes(
    normalizedDisplay,
  )
}

export function isShallowInlineHTMLElement(
  element: HTMLElement,
  computedStyle?: CSSStyleDeclaration,
  config?: Config,
  isBesideProse?: boolean,
): boolean {
  // to prevent too many inline nodes that make <body> as a paragraph node
  if (!element.textContent?.trim()) {
    return false
  }

  if (isForceBlockTagElement(element, config)) {
    return false
  }

  const style = computedStyle ?? window.getComputedStyle(element)

  if (isLargeInitialFloatingLetter(element, style, config)) {
    return true
  }

  return (
    isInlineDisplay(style.display) && !isInlineBlockContainer(element, style, config, isBesideProse)
  )
}

// Note: !(inline node) != block node because of `notranslate` class and all cases not in the if else block
export function isShallowBlockTransNode(node: Node, config?: Config): boolean {
  if (isTextNode(node)) {
    return false
  } else if (isHTMLElement(node)) {
    return isShallowBlockHTMLElement(node, undefined, config)
  }
  return false
}

export function isShallowBlockHTMLElement(
  element: HTMLElement,
  computedStyle?: CSSStyleDeclaration,
  config?: Config,
  isBesideProse?: boolean,
): boolean {
  if (isForceBlockTagElement(element, config)) {
    return true
  }

  const style = computedStyle ?? window.getComputedStyle(element)

  if (isLargeInitialFloatingLetter(element, style, config)) {
    return false
  }

  return (
    !isInlineDisplay(style.display) || isInlineBlockContainer(element, style, config, isBesideProse)
  )
}

const LETTER_RE = /\p{L}/u

/** Elements that hold one paragraph, whatever its lines look like. */
const SINGLE_PARAGRAPH_SELECTOR = "p, h1, h2, h3, h4, h5, h6, [role=heading]"

/**
 * Whether an inline-block element holds paragraphs of its own, such as a card
 * in a grid (typora.io) or a list in a multi-column section
 * (wiki.archlinux.org), and so is a block node. Read as inline, all the cards
 * in the row join one paragraph, and its translation lands after the last one.
 *
 * Beside its parent's own text, or in a paragraph or heading, it stays inline:
 * stacked blocks there are the lines or the rotating words of one sentence.
 *
 * `isBesideProse` is `hasDirectProse` of the parent. The walk passes it in
 * because looking it up for each of thousands of cards in one row took seconds.
 */
function isInlineBlockContainer(
  element: HTMLElement,
  computedStyle: CSSStyleDeclaration,
  config?: Config,
  isBesideProse?: boolean,
): boolean {
  return (
    computedStyle.display === "inline-block" &&
    hasSeparateTextBlocks(element, config) &&
    !(isBesideProse ?? hasSiblingProse(element)) &&
    element.closest(SINGLE_PARAGRAPH_SELECTOR) === null
  )
}

/**
 * Whether the element's text comes in several pieces, at least one of them a
 * block: a title over a description, or the cells of a table row.
 */
function hasSeparateTextBlocks(element: HTMLElement, config?: Config): boolean {
  let pieceCount = 0
  let firstBlock: HTMLElement | null = null

  for (const child of element.childNodes) {
    if (!hasTextInFlow(child, config)) continue

    pieceCount += 1
    if (isHTMLElement(child) && !isInlineDisplay(window.getComputedStyle(child).display)) {
      firstBlock ??= child
    }
    if (firstBlock !== null && pieceCount > 1) return true
  }

  return firstBlock !== null && hasSeparateTextBlocks(firstBlock, config)
}

/** Whether the node holds text that the walk reads and that takes up room in the layout. */
function hasTextInFlow(node: Node, config?: Config): boolean {
  if (!LETTER_RE.test(node.textContent ?? "")) return false
  if (isTextNode(node)) return true
  if (!isHTMLElement(node) || isTranslatedWrapperNode(node)) return false
  if (config !== undefined && isDontWalkIntoAndDontTranslateAsChildElement(node, config)) {
    return false
  }

  // A float or a positioned element (a tooltip, a corner badge) computes to a
  // block display too, but does not push the text around it to a new line.
  const { float, position } = window.getComputedStyle(node)
  if (position === "absolute" || position === "fixed") return false
  if (float !== "" && float !== "none") return false

  return [...node.childNodes].some((child) => hasTextInFlow(child, config))
}

/**
 * Whether the element's tag (`forceBlockTags`) makes it a block node whatever
 * its computed display.
 *
 * A <button> is in that set because it is usually a control, translated on its
 * own. One that sits in a line of text, such as an @mention in a Jira
 * comment, is part of that sentence, and making it a block splits the
 * paragraph at it. The sign is that its parent has text of
 * its own with a letter in it; a bare separator such as "|" between toolbar
 * buttons does not count. Its computed display decides after that: a button
 * whose display is block-level (`display: block`, as in Atlaskit's full-width
 * variant, or a flex or grid item) stays a block, while one only stretched with
 * `width: 100%` is still inline-block and joins the text.
 */
export function isForceBlockTagElement(element: HTMLElement, config?: Config): boolean {
  if (!getEffectiveTagSet(config, "forceBlockTags").has(element.tagName)) {
    return false
  }
  return !(element.tagName === "BUTTON" && hasSiblingProse(element))
}

function hasSiblingProse(element: HTMLElement): boolean {
  return element.parentElement !== null && hasDirectProse(element.parentElement)
}

/** Whether a text node directly in the element has a letter in it. */
export function hasDirectProse(element: HTMLElement): boolean {
  for (const child of element.childNodes) {
    if (isTextNode(child) && LETTER_RE.test(child.data)) {
      return true
    }
  }
  return false
}

/**
 * The effective tag set for one family: the site-rule override when a matched
 * rule touched it, the shipped constant otherwise. `config` is optional so
 * callers without one (tests, defensive paths) degrade to the defaults instead
 * of crashing — all production callers pass it.
 */
export function getEffectiveTagSet(
  config: Config | undefined,
  family: TagSetFamily,
): ReadonlySet<string> {
  if (config === undefined) {
    return DEFAULT_TAG_SETS[family]
  }
  return getDocumentSiteRule(config)[family] ?? DEFAULT_TAG_SETS[family]
}

export function isSiteRuleExcludedElement(element: HTMLElement, config: Config): boolean {
  const { excludeSelector, includeSelector } = getDocumentSiteRule(config)
  if (excludeSelector === null || !element.matches(excludeSelector)) {
    return false
  }
  if (includeSelector !== null) {
    // An element matching an include selector is re-included even when it also
    // matches an exclude selector. Rule data relies on this priority: e.g. the
    // github rule excludes `a[data-hovercard-type]` broadly, then whitelists
    // `a[data-hovercard-type='issue']` to bring issue titles back.
    if (element.matches(includeSelector)) {
      return false
    }
    // A nested include target does not reopen an excluded subtree. Traversal
    // stops at this element, so its descendants remain excluded as well.
  }
  return true
}

export function isSiteRuleForceBlockNodeElement(element: HTMLElement, config: Config): boolean {
  const { forceBlockNodeSelector } = getDocumentSiteRule(config)
  return forceBlockNodeSelector !== null && element.matches(forceBlockNodeSelector)
}

export function isSiteRuleForceBlockStyleElement(element: HTMLElement, config: Config): boolean {
  const { forceBlockStyleSelector } = getDocumentSiteRule(config)
  return forceBlockStyleSelector !== null && element.matches(forceBlockStyleSelector)
}

export function isSiteRuleForceInlineNodeElement(element: HTMLElement, config: Config): boolean {
  const { forceInlineNodeSelector } = getDocumentSiteRule(config)
  return forceInlineNodeSelector !== null && element.matches(forceInlineNodeSelector)
}

export function isSiteRuleForceInlineStyleElement(element: HTMLElement, config: Config): boolean {
  const { forceInlineStyleSelector } = getDocumentSiteRule(config)
  return forceInlineStyleSelector !== null && element.matches(forceInlineStyleSelector)
}

export function isSiteRulePreserveTextElement(element: HTMLElement, config: Config): boolean {
  const { preserveTextSelector } = getDocumentSiteRule(config)
  return preserveTextSelector !== null && element.matches(preserveTextSelector)
}

export function isSiteRuleAtomElement(element: HTMLElement, config: Config): boolean {
  const { atomSelector } = getDocumentSiteRule(config)
  return atomSelector !== null && element.matches(atomSelector)
}

/**
 * An inline atom is a rendered formula whose subtree is opaque to translation:
 * bilingual mode sends a placeholder instead of its text and clones the
 * element back into the translation. Native MathML roots are atoms by tag
 * (MathML keeps lowercase local names inside an HTML document); everything
 * else comes from the `atomSelectors` site-rule family. Atoms are already
 * walk-blocked because the resolver folds atom selectors into
 * `preserveTextSelector`, so this predicate is only consulted by extraction.
 */
export function isInlineAtomElement(element: HTMLElement, config: Config): boolean {
  return element.localName === "math" || isSiteRuleAtomElement(element, config)
}

/**
 * Whitelist gate: when the effective site rule declares `includeSelectors`,
 * only elements inside (or matching) one of them may become translation
 * paragraphs. Rules without `includeSelectors` include everything.
 *
 * Note: exclusion wins unless the excluded element itself also matches an
 * include selector (see isSiteRuleExcludedElement) — exclude selectors can
 * still carve holes inside included regions.
 */
export function isWithinIncludeScope(element: HTMLElement, config: Config): boolean {
  const { includeSelector } = getDocumentSiteRule(config)
  return includeSelector === null || element.closest(includeSelector) !== null
}

export function isDontWalkIntoButTranslateAsChildElement(
  element: HTMLElement,
  config?: Config,
): boolean {
  // The document shell is exempt from the `notranslate` class rule. This
  // predicate means "don't descend, but let the parent translate this as one
  // inline chunk" — neither <html> nor <body> has a translatable parent to fold
  // that text into, so blocking either one drops the whole document instead of
  // merging it. Telegram Web A ships `<html class="notranslate">`, while EdStem
  // and Featurebase ship `<body class="notranslate">`. Honoring an explicit
  // page-translation request over a page-shell opt-out mirrors the existing
  // decision to ignore the `translate="no"` attribute (#459). Nested
  // `notranslate` elements — read frog's own injected UI included — still block
  // normally.
  const isDocumentShell =
    element === element.ownerDocument.documentElement || element === element.ownerDocument.body
  const dontWalkClass = element.classList.contains(NOTRANSLATE_CLASS) && !isDocumentShell

  const dontWalkTag = getEffectiveTagSet(config, "dontWalkButTranslateTags").has(element.tagName)

  const dontWalkPreserveText =
    config !== undefined && isSiteRulePreserveTextElement(element, config)

  // issue: https://github.com/mengxi-ream/read-frog/issues/459
  // const dontWalkAttr = element.getAttribute('translate') === 'no'

  return dontWalkClass || dontWalkTag || dontWalkPreserveText
}

// https://github.com/mengxi-ream/read-frog/issues/940
function isInsideContentContainer(element: HTMLElement): boolean {
  let current: HTMLElement | null = element.parentElement
  while (current) {
    if (current.tagName === "ARTICLE" || current.tagName === "MAIN") {
      return true
    }
    current = current.parentElement
  }
  return false
}

export function isDontWalkIntoAndDontTranslateAsChildElement(
  element: HTMLElement,
  config: Config,
): boolean {
  // Cheap structural predicates first; the getComputedStyle check runs last
  // because it can force a style recalculation, and the full-page walk
  // evaluates this predicate for every element (#1881).
  //
  // PRE is in the default set because an authored <pre> holds code, logs or
  // ASCII art. The browser's own <pre> around a .txt or .md file is let through
  // by the built-in `readfrog-plain-text-document` rule, which matches on
  // document type rather than site, so site and user rules can still override it.
  const dontWalkInvalidTag = getEffectiveTagSet(config, "dontWalkTags").has(element.tagName)
  if (dontWalkInvalidTag) return true

  // The `hidden` attribute hides only through the UA stylesheet's
  // `display: none`, so the computed-style check below decides it: author CSS
  // can show a `hidden` element, as science.nasa.gov does with a
  // `<div hidden>` set to `display: block` that holds its secondary nav
  // (#1474). `hidden="until-found"` hides through `content-visibility` instead,
  // which that check does not read; the browser drops the attribute when it
  // reveals the content, and the attribute mutation re-walks it then.
  const dontWalkUntilFound = element.getAttribute("hidden")?.toLowerCase() === "until-found"
  if (dontWalkUntilFound) return true

  const dontWalkVisuallyHidden = ["sr-only", "visually-hidden"].some((cls) =>
    element.classList.contains(cls),
  )
  if (dontWalkVisuallyHidden) return true

  const dontWalkContent =
    config.pageTranslation.page.range !== "all" &&
    getEffectiveTagSet(config, "mainContentIgnoreTags").has(element.tagName) &&
    !isInsideContentContainer(element)
  if (dontWalkContent) return true

  const dontWalkCustomElement =
    !isDontWalkIntoButTranslateAsChildElement(element, config) &&
    isSiteRuleExcludedElement(element, config)
  if (dontWalkCustomElement) return true

  const computedStyle = window.getComputedStyle(element)
  if (usesIconFont(computedStyle.fontFamily)) return true
  const hidden = computedStyle.display === "none" || computedStyle.visibility === "hidden"
  return hidden && !isSiteRuleWalkHiddenElement(element, computedStyle, config)
}

/**
 * Whether a site rule asks the walk to enter `element` although its computed
 * style hides it (`walkHiddenSelectors`). The matched element is entered
 * whatever hides it. Below it, only `visibility: hidden` inherited from that
 * region is waived: a descendant the site hides on its own (a mobile-only back
 * button inside a desktop menu) stays out of the walk and of the translated
 * text.
 */
function isSiteRuleWalkHiddenElement(
  element: HTMLElement,
  computedStyle: CSSStyleDeclaration,
  config: Config,
): boolean {
  const { walkHiddenSelector } = getDocumentSiteRule(config)
  if (walkHiddenSelector === null) return false
  if (element.matches(walkHiddenSelector)) return true
  if (computedStyle.display === "none") return false
  const parent = element.parentElement
  return (
    parent !== null &&
    window.getComputedStyle(parent).visibility === "hidden" &&
    parent.closest(walkHiddenSelector) !== null
  )
}

/**
 * The walk-blocking predicate shared by the traversal (which stops descent at
 * such elements) and the mutation pipeline's walkability cache.
 */
export function isWalkBlockedElement(element: HTMLElement, config: Config): boolean {
  return (
    isDontWalkIntoButTranslateAsChildElement(element, config) ||
    isDontWalkIntoAndDontTranslateAsChildElement(element, config)
  )
}

export function isInlineTransNode(node: TransNode): boolean {
  if (isTextNode(node)) {
    return true
  }
  return node.hasAttribute(INLINE_ATTRIBUTE)
}

export function isBlockTransNode(node: TransNode): boolean {
  if (isTextNode(node)) {
    return false
  }
  return node.hasAttribute(BLOCK_ATTRIBUTE)
}

type NaturalTransNodeKind = "block" | "inline" | "none"

// Traversal labels are the effective node classification after site-rule
// overrides. Keep how the element is laid out separately, so translation
// wrapper layout never reads a Node-only override as a Style instruction.
// Without an override it matches the label, with one exception: an inline-block
// card with no forced block (a heading, a list) in it is a block node, but
// "inline" here, because it sits in a line with its neighbors.
// WeakMap avoids exposing another marker attribute to host-page CSS and
// mutation observers. Marker-only fallback covers retry/tests whose labels
// predate this module state (for example, an extension reload on a live tab).
const naturalTransNodeKinds = new WeakMap<HTMLElement, NaturalTransNodeKind>()

export function setNaturalTransNodeKind(element: HTMLElement, kind: NaturalTransNodeKind): void {
  naturalTransNodeKinds.set(element, kind)
}

export function isNaturalInlineTransNode(node: TransNode): boolean {
  if (isTextNode(node)) {
    return true
  }
  const kind = naturalTransNodeKinds.get(node)
  return kind === undefined ? isInlineTransNode(node) : kind === "inline"
}

export function isNaturalBlockTransNode(node: TransNode): boolean {
  if (isTextNode(node)) {
    return false
  }
  const kind = naturalTransNodeKinds.get(node)
  return kind === undefined ? isBlockTransNode(node) : kind === "block"
}

/**
 * More reliable check for HTML elements that works across different contexts (iframe, shadow DOM)
 * avoid using instanceof HTMLElement
 * @param node - The node to check
 * @returns Whether the node is an HTML element
 */
export function isHTMLElement(node: Node): node is HTMLElement {
  return (
    node.nodeType === Node.ELEMENT_NODE &&
    node.nodeName !== undefined &&
    "tagName" in node &&
    "getAttribute" in node &&
    "setAttribute" in node
  )
}

export function isElement(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE
}

/**
 * More reliable check for Text nodes that works across different contexts
 * avoid using instanceof Text
 * @param node - The node to check
 * @returns Whether the node is a Text node
 */
export function isTextNode(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE && "textContent" in node && "data" in node
}

export function isTransNode(node: Node): node is TransNode {
  return isHTMLElement(node) || isTextNode(node)
}

export function isIFrameElement(node: Node): node is HTMLIFrameElement {
  return node.nodeType === Node.ELEMENT_NODE && node.nodeName === "IFRAME"
}

export function isTranslatedWrapperNode(node: Node) {
  return isHTMLElement(node) && node.classList.contains(CONTENT_WRAPPER_CLASS)
}

/**
 * Check if a node is translated content (block or inline)
 */
export function isTranslatedContentNode(node: Node): boolean {
  return (
    isHTMLElement(node) &&
    (node.classList.contains(BLOCK_CONTENT_CLASS) || node.classList.contains(INLINE_CONTENT_CLASS))
  )
}

/**
 * Check if an element has an ancestor that should not be walked into
 */
export function hasNoWalkAncestor(element: HTMLElement, config: Config): boolean {
  let current: HTMLElement | null = element.parentElement
  while (current) {
    if (isWalkBlockedElement(current, config)) {
      return true
    }
    current = current.parentElement
  }
  return false
}
