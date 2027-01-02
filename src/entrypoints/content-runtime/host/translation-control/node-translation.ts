import type { Config } from "@/types/config/config"
import type { Point } from "@/types/dom"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { getLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { promptForBuiltInAiRefusal } from "@/utils/content-runtime/built-in-ai-prompt"
import { getPictureActions } from "@/utils/content-runtime/pictures"
import { findNearestAncestorBlockNodeAt } from "@/utils/host/dom/find"
import { removeOrShowNodeTranslation } from "@/utils/host/translate/node-manipulation"
import {
  isPageTranslationRequestFailureClaimed,
  onPageTranslationRequestFailed,
} from "@/utils/host/translate/translation-session"
import { getBuiltInAiRefusalKind } from "@/utils/hosted-ai/refusal"
import { sendMessage } from "@/utils/message"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { createNodeTranslationPreview } from "./node-translation-preview"
import { registerNodeTranslationTriggerListeners } from "./node-translation-trigger"
import { registerParagraphGestures } from "./paragraph-gestures"

/**
 * Registers node translation triggers based on the current config.
 * Returns a teardown function to remove all listeners.
 *
 * Config is read on demand when the interaction fires so long-lived content
 * scripts don't drift if the page was frozen and missed storage events.
 */
export function registerNodeTranslationTriggers(): () => void {
  const ac = new AbortController()
  const { signal } = ac

  const getCurrentConfig = async (): Promise<Config | null> => {
    const config = await getLocalConfig()
    if (signal.aborted) return null
    return config ?? DEFAULT_CONFIG
  }

  let hasRequestedIframeInjection = false

  const requestIframeInjectionAfterSuccessfulTopFrameNodeTranslation = () => {
    if (hasRequestedIframeInjection || window !== window.top || signal.aborted) return

    hasRequestedIframeInjection = true
    void sendMessage("injectCurrentIframesAfterTopFrameNodeTranslation", undefined).catch(
      () => undefined,
    )
  }

  const translateNode = async (block: Element, config: Config, only?: Node) => {
    // A paragraph's error is drawn in place and reported, never thrown, and the call
    // returns once every paragraph of the node is done, so its refusals are the ones
    // reported meanwhile. Another node's hover can overlap and land here too: the prompt
    // is one per refusal, whichever node it names.
    let refusal: unknown
    const stopListening = onPageTranslationRequestFailed((error) => {
      if (refusal === undefined && getBuiltInAiRefusalKind(error)) {
        refusal = error
      }
    })
    let didTranslate: boolean
    try {
      didTranslate = await removeOrShowNodeTranslation(block, config, only)
    } finally {
      stopListening()
    }
    if (didTranslate) {
      requestIframeInjectionAfterSuccessfulTopFrameNodeTranslation()
    }

    // A page-translation session that already asked about this refusal answers for it.
    if (
      refusal === undefined ||
      signal.aborted ||
      isPageTranslationRequestFailureClaimed(refusal)
    ) {
      return
    }
    void promptForBuiltInAiRefusal(refusal, {
      // Hover translation runs on page translation's provider.
      feature: "pageTranslation",
      analyticsFeature: ANALYTICS_FEATURE.PAGE_TRANSLATION,
      trigger: "user",
      retry: () => void retranslateNode(block, only),
    })
  }

  /**
   * After a switch to machine translation: the node's paragraphs all carry a translation
   * or an inline error now, so the first toggle takes them off and the second translates
   * the node again on the new provider.
   */
  const retranslateNode = async (block: Element, only?: Node) => {
    const config = await getCurrentConfig()
    if (!config) return
    await removeOrShowNodeTranslation(block, config, only)
    await translateNode(block, config, only)
  }

  // Over a picture the key means that, for an account that can have it translated. Whether it can
  // may only be known once the key is released: for any other, it means the block found there.
  const blocksBehind = new WeakMap<Element, Element | null>()
  const findTarget = (point: Point, config: Config): Element | null => {
    const block = findNearestAncestorBlockNodeAt(point, config)
    const picture = getPictureActions()?.hotkeyPictureAt(point, block)
    if (picture) blocksBehind.set(picture, block)
    // The block may be a picture too, one the key doesn't translate.
    else if (block) blocksBehind.delete(block)
    return picture ?? block
  }
  const translateTarget = async (target: Element, config: Config) => {
    const behind = blocksBehind.get(target)
    if (behind === undefined) {
      await translateNode(target, config)
      return
    }
    const isTaken = await getPictureActions()?.toggleByHotkey(target as HTMLImageElement)
    if (!isTaken && behind && !signal.aborted) await translateNode(behind, config)
  }
  const preview = createNodeTranslationPreview(findTarget)
  const teardownTriggerListeners = registerNodeTranslationTriggerListeners({
    getConfig: getCurrentConfig,
    onTrigger: translateTarget,
    findTarget,
    preview,
  })

  const teardownGestures = isPhoneOrTabletBrowser()
    ? registerParagraphGestures({
        getConfig: getCurrentConfig,
        onTrigger: ({ block, text }, config) => {
          void translateNode(block, config, text)
        },
      })
    : undefined

  // Teardown: abort all listeners + cancel pending timers
  return () => {
    ac.abort()
    teardownTriggerListeners()
    teardownGestures?.()
    preview.destroy()
  }
}
