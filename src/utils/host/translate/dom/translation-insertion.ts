import type { Config } from "@/types/config/config"
import type { TranslationNodeStyleConfig } from "@/types/config/translate"
import type { TransNode } from "@/types/dom"
import { getDocumentSiteRule } from "@/utils/site-rules/effective"
import {
  ALIGN_START_ATTRIBUTE,
  BLOCK_CONTENT_CLASS,
  FLOAT_WRAP_ATTRIBUTE,
  INLINE_CONTENT_CLASS,
  NOTRANSLATE_CLASS,
} from "../../../constants/dom-labels"
import { isHTMLElement, isNaturalBlockTransNode, isNaturalInlineTransNode } from "../../dom/filter"
import { getOwnerDocument } from "../../dom/node"
import { readDirectionAround } from "../translation-attributes"
import { decorateTranslationNode } from "../ui/decorate-translation"
import { isForceInlineTranslation, isShortInlineTranslationText } from "../ui/translation-utils"

interface TranslationInsertionContext {
  layoutSource: TransNode
  /** Nodes whose source text is represented by this wrapper. */
  styleSources?: readonly TransNode[]
  sourceText: string
  isCurrent?: () => boolean
  // Fired synchronously right after the translated node is appended, BEFORE
  // the decorate await. This is the only sound point to snapshot the wrapper's
  // expected content (#1918): earlier and the isCurrent() entry guard would
  // see a mismatch and self-destruct the translation; later (after the await)
  // and a site rewrite landing in the await window would be canonized as the
  // expected content. Not fired on the no-append early return, so stray empty
  // wrappers never enter tamper surveillance.
  onContentInserted?: (wrapper: HTMLElement) => void
  /**
   * Fills the translated span. Defaults to a single text node; bilingual
   * paragraphs with inline atoms (formulas) pass a renderer that rebuilds the
   * text around cloned formula elements. Runs on the still-detached span, so
   * the wrapper still receives ONE append and the #1918 snapshot below sees
   * the final content.
   */
  renderTranslatedContent?: (translatedNode: HTMLElement, translatedText: string) => void
  /**
   * The layout source's computed display, when the caller read it before
   * putting anything into the page. Read here otherwise, which comes right
   * after the spinner is taken out: on a page whose :has() rules make any
   * change restyle the whole document, that read costs a full restyle for
   * each paragraph that lands in the same task.
   */
  layoutSourceDisplay?: string
}

function sourceRunMatchesSelector(sources: readonly TransNode[], selector: string | null): boolean {
  if (selector === null) return false

  return sources.some((source) => {
    const element = isHTMLElement(source) ? source : source.parentElement
    return element?.matches(selector) ?? false
  })
}

function resolveLineHeight(style: CSSStyleDeclaration): number | null {
  const lineHeight = Number.parseFloat(style.lineHeight)
  if (Number.isFinite(lineHeight) && lineHeight > 0) return lineHeight

  // `line-height: normal` is a keyword, not a length; approximate from the font.
  const fontSize = Number.parseFloat(style.fontSize)
  if (Number.isFinite(fontSize) && fontSize > 0) return fontSize * 1.5

  return null
}

/** Bottom of everything that precedes the wrapper inside its parent. */
function measureContentBottomBeforeWrapper(wrapper: HTMLElement): number | null {
  const host = wrapper.parentElement
  if (!host) return null

  const range = getOwnerDocument(host).createRange()
  range.setStart(host, 0)
  range.setEndBefore(wrapper)
  const rect = range.getBoundingClientRect()
  // Nothing precedes the wrapper (or the host is not laid out): all-zero rect.
  if (rect.width <= 0 && rect.height <= 0) return null

  return rect.bottom
}

/**
 * A block translation renders as `inline-block` (translation-node-preset.css) so
 * its decoration hugs the text. That makes it an atomic inline: when a float
 * leaves the line too narrow, the browser drops the entire box below the float
 * rather than wrapping the text beside it. Against a tall float — a Wikipedia
 * infobox easily runs a few thousand pixels — the translation is stranded that
 * far below the paragraph it belongs to, leaving a huge blank gap.
 *
 * Detect the drop by measuring where the translation actually landed instead of
 * hunting for the float in the DOM. The float is frequently nowhere near the
 * paragraph in the tree: on ja.wikipedia the infobox floats out of a sibling of
 * an ancestor `<section>`, so a scan of the paragraph's own siblings never sees
 * it. Layout truth is structure-agnostic and costs two rect reads.
 */
function isDisplacedBelowFloat(translatedNode: HTMLElement): boolean {
  const wrapper = translatedNode.parentElement
  if (!wrapper) return false

  const contentBottom = measureContentBottomBeforeWrapper(wrapper)
  if (contentBottom === null) return false

  const translatedRect = translatedNode.getBoundingClientRect()
  if (translatedRect.height <= 0) return false

  const style = window.getComputedStyle(translatedNode)
  // The box sits on the baseline of the line it opens, and that line is at least
  // as tall as the source text's line height, which the wrapper inherits. When
  // custom CSS makes the translation smaller than its source (16px under an
  // 80px heading on a 115px line), the box lands that much lower with no float
  // anywhere, so judge the gap by the taller of the two line heights.
  const lineHeight = Math.max(
    resolveLineHeight(style) ?? 0,
    resolveLineHeight(window.getComputedStyle(wrapper)) ?? 0,
  )
  // Without font metrics there is no scale to judge the gap against, and a zero
  // threshold would flag every ordinary translation. Leave the layout alone.
  if (lineHeight === 0) return false
  const marginTop = Number.parseFloat(style.marginTop) || 0

  // Undisplaced, the translation opens the line right after the source text, so
  // the gap is just its top margin plus line leading. Allowing a whole extra
  // line keeps normal spacing well clear of the threshold while any real float
  // drop — at minimum the float's remaining height — stays far above it.
  return translatedRect.top - contentBottom > marginTop + lineHeight
}

export function addInlineTranslation(
  ownerDoc: Document,
  translatedWrapperNode: HTMLElement,
  translatedNode: HTMLElement,
): void {
  const spaceNode = ownerDoc.createElement("span")
  spaceNode.textContent = "\u00A0\u00A0"
  translatedWrapperNode.appendChild(spaceNode)
  translatedNode.className = `${NOTRANSLATE_CLASS} ${INLINE_CONTENT_CLASS}`
}

export function addBlockTranslation(
  ownerDoc: Document,
  translatedWrapperNode: HTMLElement,
  translatedNode: HTMLElement,
): void {
  const brNode = ownerDoc.createElement("br")
  translatedWrapperNode.appendChild(brNode)
  translatedNode.className = `${NOTRANSLATE_CLASS} ${BLOCK_CONTENT_CLASS}`
}

export async function insertTranslatedNodeIntoWrapper(
  translatedWrapperNode: HTMLElement,
  {
    layoutSource,
    styleSources,
    sourceText,
    isCurrent,
    onContentInserted,
    renderTranslatedContent,
    layoutSourceDisplay: knownLayoutSourceDisplay,
  }: TranslationInsertionContext,
  translatedText: string,
  translationNodeStyle: TranslationNodeStyleConfig,
  config: Config,
  forceBlockTranslation: boolean = false,
): Promise<void> {
  if (isCurrent && !isCurrent()) return

  // Use the wrapper's owner document
  const ownerDoc = getOwnerDocument(translatedWrapperNode)
  const translatedNode = ownerDoc.createElement("span")
  const layoutSourceDisplay = isHTMLElement(layoutSource)
    ? (knownLayoutSourceDisplay ?? window.getComputedStyle(layoutSource).display)
    : undefined
  const { forceBlockStyleSelector, forceInlineStyleSelector } = getDocumentSiteRule(config)
  const wrapperStyleSources = styleSources ?? [layoutSource]
  const siteRuleForceBlockStyle = sourceRunMatchesSelector(
    wrapperStyleSources,
    forceBlockStyleSelector,
  )
  const siteRuleForceInlineStyle = sourceRunMatchesSelector(
    wrapperStyleSources,
    forceInlineStyleSelector,
  )
  const forceInlineTranslation = isForceInlineTranslation(layoutSource, layoutSourceDisplay, config)
  const shortInlineTranslation =
    isShortInlineTranslationText(sourceText) && layoutSourceDisplay !== "contents"

  // Site style overrides are the explicit outer priority. Existing layout
  // heuristics and the pre-Node-override classification remain fallbacks
  // within that boundary, so Node-only rules cannot change wrapper styling.
  if (siteRuleForceBlockStyle) {
    addBlockTranslation(ownerDoc, translatedWrapperNode, translatedNode)
  } else if (siteRuleForceInlineStyle) {
    addInlineTranslation(ownerDoc, translatedWrapperNode, translatedNode)
  } else if (forceInlineTranslation) {
    addInlineTranslation(ownerDoc, translatedWrapperNode, translatedNode)
  } else if (forceBlockTranslation) {
    addBlockTranslation(ownerDoc, translatedWrapperNode, translatedNode)
  } else if (shortInlineTranslation) {
    addInlineTranslation(ownerDoc, translatedWrapperNode, translatedNode)
  } else if (isNaturalInlineTransNode(layoutSource)) {
    addInlineTranslation(ownerDoc, translatedWrapperNode, translatedNode)
  } else if (isNaturalBlockTransNode(layoutSource)) {
    addBlockTranslation(ownerDoc, translatedWrapperNode, translatedNode)
  } else {
    // not inline or block, maybe notranslate
    return
  }

  if (renderTranslatedContent) {
    renderTranslatedContent(translatedNode, translatedText)
  } else {
    translatedNode.textContent = translatedText
  }
  translatedWrapperNode.appendChild(translatedNode)
  // Synchronous, pre-await: see TranslationInsertionContext.onContentInserted.
  onContentInserted?.(translatedWrapperNode)
  await decorateTranslationNode(translatedNode, translationNodeStyle)

  if (isCurrent && !isCurrent()) return

  // GitHub renders footnotes inside <sub> with line-height: 0. The original
  // text wraps in the outer paragraph's line boxes, but our block translation
  // is an inline-block inside <sub> and lays out its own lines. Inheriting
  // that zero line height gives those lines no vertical advance: they paint
  // at the same y coordinate while the translation's content box has no height.
  // Inline translations still flow through the paragraph's line boxes, so
  // leave their inherited line height alone.
  if (
    translatedNode.classList.contains(BLOCK_CONTENT_CLASS) &&
    Number.parseFloat(window.getComputedStyle(translatedNode).lineHeight) === 0
  ) {
    translatedNode.style.lineHeight = "normal"
  }

  const place = translatedWrapperNode.parentElement
  if (
    place &&
    translatedNode.classList.contains(BLOCK_CONTENT_CLASS) &&
    readDirectionAround(place, config).alignStart
  ) {
    translatedNode.setAttribute(ALIGN_START_ATTRIBUTE, "")
  }

  if (
    translatedNode.classList.contains(BLOCK_CONTENT_CLASS) &&
    isDisplacedBelowFloat(translatedNode)
  ) {
    translatedNode.setAttribute(FLOAT_WRAP_ATTRIBUTE, "true")
  }
}
