import type { Config } from "@/types/config/config"
import type { WorkPacer } from "@/utils/scheduler"
import { createWorkPacer, pauseIfBudgetSpent } from "@/utils/scheduler"
import {
  BLOCK_ATTRIBUTE,
  CONTENT_WRAPPER_CLASS,
  PARAGRAPH_ATTRIBUTE,
  TRANSLATION_ONLY_ATTRIBUTE,
  WALKED_ATTRIBUTE,
} from "../../../constants/dom-labels"
import {
  isHTMLElement,
  isNaturalBlockTransNode,
  isSiteRuleForceBlockStyleElement,
} from "../../dom/filter"
import { translateNodes } from "./translation-modes"
import { getTranslationOnlyAnchorState } from "./translation-state"

/**
 * Marker attributes can outlive their WeakMap state (extension reload on a
 * live tab). A ghost marker must not block walks forever — heal it and treat
 * the region as untranslated.
 */
function hasLiveTranslationOnlyAnchor(element: HTMLElement): boolean {
  const candidates: HTMLElement[] = element.hasAttribute(TRANSLATION_ONLY_ATTRIBUTE)
    ? [element]
    : []
  candidates.push(...element.querySelectorAll<HTMLElement>(`[${TRANSLATION_ONLY_ATTRIBUTE}]`))
  let live = false
  for (const candidate of candidates) {
    if (getTranslationOnlyAnchorState(candidate)) live = true
    else candidate.removeAttribute(TRANSLATION_ONLY_ATTRIBUTE)
  }
  return live
}

/**
 * Whether `child` ends a run of a paragraph's inline nodes and is translated
 * on its own: a block node, or, in translationOnly mode, a <button> in a line
 * of text or an element holding one. translationOnly rebuilds a run from the
 * provider's reply, and a reply that moves such a button (a Jira @mention put
 * first in Japanese) cannot be lined up with the live one again: the page
 * would get a copy without its listeners, or one button would get another's
 * label. Bilingual mode leaves the source nodes alone, so the button stays in
 * its sentence there.
 */
function endsRun(child: ChildNode, config: Config): child is HTMLElement {
  if (!isHTMLElement(child)) return false
  if (child.hasAttribute(BLOCK_ATTRIBUTE)) return true
  return (
    config.pageTranslation.mode === "translationOnly" &&
    (child.tagName === "BUTTON" || child.querySelector("button") !== null)
  )
}

export async function translateWalkedElement(
  element: HTMLElement,
  walkId: string,
  config: Config,
  toggle: boolean = false,
  pacer: WorkPacer = createWorkPacer(),
  // Liveness gate re-checked after every yield. Because pacing spreads a giant
  // subtree's expansion across seconds, a session cancelled mid-expansion must
  // stop here — the WALKED attribute alone does not (stop() never strips it),
  // so without this the walk keeps inserting wrappers/spinners into the page
  // the user just cleared (#1881).
  shouldContinue: () => boolean = () => true,
  forceRetranslation: boolean = false,
): Promise<void> {
  // Self-pacing: a giant observed subtree (a flat article can label as ONE
  // huge paragraph unit, #1881) must not expand into thousands of wrapper
  // insertions in a single task. Intersection-callback batches share one
  // pacer so a burst of entries is throttled globally.
  await pauseIfBudgetSpent(pacer)
  if (!shouldContinue()) return

  // Translated regions are skipped on non-toggle walks. In-place-swapped
  // paragraphs leave no wrapper, so also check the anchor marker attribute.
  if (
    !toggle &&
    (element.querySelector(`.${CONTENT_WRAPPER_CLASS}`) || hasLiveTranslationOnlyAnchor(element))
  ) {
    return
  }

  // if the walkId is not the same, return
  if (element.getAttribute(WALKED_ATTRIBUTE) !== walkId) return

  const promises: Promise<void>[] = []

  if (element.hasAttribute(PARAGRAPH_ATTRIBUTE)) {
    let hasRunEndingChild = false
    let hasBlockLayoutChild = false

    for (const child of element.childNodes) {
      if (isHTMLElement(child)) {
        if (endsRun(child, config)) {
          hasRunEndingChild = true
        }
        if (
          isNaturalBlockTransNode(child) ||
          (child.hasAttribute(BLOCK_ATTRIBUTE) && isSiteRuleForceBlockStyleElement(child, config))
        ) {
          hasBlockLayoutChild = true
        }
      }
    }

    const computedStyle = window.getComputedStyle(element)
    const isFlexParent = computedStyle.display.includes("flex")

    if (!hasRunEndingChild) {
      promises.push(translateNodes([element], walkId, toggle, config, false, forceRetranslation))
    } else {
      // prevent children change during iteration
      const children = [...element.childNodes]
      let consecutiveInlineNodes: ChildNode[] = []
      for (const child of children) {
        if (endsRun(child, config)) {
          // A Node-only forced block may split the translation run without
          // changing wrapper layout. Natural block children and the combined
          // Node+Style shape produced by legacy force-block migration retain
          // the old group-level block wrapper hint.
          promises.push(
            translateNodes(
              consecutiveInlineNodes,
              walkId,
              toggle,
              config,
              !isFlexParent && hasBlockLayoutChild,
              forceRetranslation,
            ),
          )
          consecutiveInlineNodes = []
          promises.push(
            translateWalkedElement(
              child,
              walkId,
              config,
              toggle,
              pacer,
              shouldContinue,
              forceRetranslation,
            ),
          )
        } else {
          consecutiveInlineNodes.push(child)
        }
      }

      if (consecutiveInlineNodes.length) {
        promises.push(
          translateNodes(
            consecutiveInlineNodes,
            walkId,
            toggle,
            config,
            !isFlexParent && hasBlockLayoutChild,
            forceRetranslation,
          ),
        )
      }
    }
  } else {
    for (const child of element.childNodes) {
      if (isHTMLElement(child)) {
        promises.push(
          translateWalkedElement(
            child,
            walkId,
            config,
            toggle,
            pacer,
            shouldContinue,
            forceRetranslation,
          ),
        )
      }
    }
    if (element.shadowRoot) {
      for (const child of element.shadowRoot.children) {
        if (isHTMLElement(child)) {
          promises.push(
            translateWalkedElement(
              child,
              walkId,
              config,
              toggle,
              pacer,
              shouldContinue,
              forceRetranslation,
            ),
          )
        }
      }
    }
  }
  // This simultaneously ensures that when concurrent translation
  // and external await call this function, all translations are completed
  await Promise.all(promises)
}
