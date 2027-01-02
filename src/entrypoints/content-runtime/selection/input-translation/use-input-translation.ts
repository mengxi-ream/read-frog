import type { LanguageTag } from "@read-frog/definitions"
import type { HotkeyChord } from "@tanstack/hotkeys"
import type { InputTranslationHotkey } from "@/utils/constants/input-translation"
import { matchesKeyboardEvent } from "@tanstack/hotkeys"
import { useAtomValue } from "jotai"
import { createElement, useCallback, useEffect, useRef } from "react"
import { BuiltInAiErrorToastDescription } from "@/components/built-in-ai-request-id"
import { toastManager } from "@/components/ui/base-ui/toast"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { createFeatureUsageContext, trackFeatureUsed } from "@/utils/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { classifyResolvedProvider, UNKNOWN_FEATURE_PROVIDER } from "@/utils/analytics-provider"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { INPUT_REPLACE_REQUEST_TYPE } from "@/utils/constants/input-injector"
import { promptForBuiltInAiRefusal } from "@/utils/content-runtime/built-in-ai-prompt"
import { getDeepActiveElement } from "@/utils/dom/active-element"
import { toastProviderNeedsReselect } from "@/utils/host/translate/translate-text"
import { translateTextForInput } from "@/utils/host/translate/translate-variants"
import { getBuiltInAiRefusalKind } from "@/utils/hosted-ai/refusal"
import { getBuiltInAiRequestId } from "@/utils/hosted-ai/request-id"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { HostedAiProviderUnavailableError } from "@/utils/providers/provider-ref"
import {
  isUsableProviderRef,
  resolveProviderRefForCapability,
} from "@/utils/providers/provider-registry"
import { isShortcutEmpty, isValidShortcut } from "@/utils/shortcut"
import { readEditableText } from "./editable-text"

const log = createLogger("selection/input-translation")

const SPACE_KEY = " "
const TRIGGER_COUNT = 3
const LAST_CYCLE_SWAPPED_KEY = "read-frog-input-translation-last-cycle-swapped"
const SPINNER_ID = "read-frog-input-translation-spinner"
/** Hammering the hotkey must stack one toast, not one per attempt. */
const HOSTED_UNAVAILABLE_TOAST_ID = "input-translation-hosted-unavailable"
const FAILED_TOAST_ID = "input-translation-failed"

function getLastCycleSwapped(): boolean {
  try {
    return sessionStorage.getItem(LAST_CYCLE_SWAPPED_KEY) === "true"
  } catch {
    return false
  }
}

function setLastCycleSwapped(swapped: boolean): void {
  try {
    sessionStorage.setItem(LAST_CYCLE_SWAPPED_KEY, String(swapped))
  } catch {
    // sessionStorage may not be available
  }
}

/**
 * Create and show a loading spinner near the input element
 * Uses the same style as page translation loading (border spinner with primary color)
 */
function showSpinner(element: HTMLElement): () => void {
  // Remove any existing spinner
  const existingSpinner = document.getElementById(SPINNER_ID)
  if (existingSpinner) {
    existingSpinner.remove()
  }

  // Create spinner element - same style as createLightweightSpinner in translate/ui/spinner.ts
  const spinner = document.createElement("span")
  spinner.id = SPINNER_ID

  // Use the same border spinner style as page translation
  // Colors: brand yellow (oklch(76.034% 0.12361 82.191)) and muted gray
  spinner.style.cssText = `
    --rf-brand: oklch(76.034% 0.12361 82.191);
    position: absolute !important;
    display: inline-block !important;
    width: 10px !important;
    height: 10px !important;
    border: 3px solid #e5e5e5 !important;
    border-top: 3px solid var(--rf-brand) !important;
    border-radius: 50% !important;
    box-sizing: content-box !important;
    z-index: 999999 !important;
    pointer-events: none !important;
  `

  // Respect user's motion preferences for accessibility
  const prefersReducedMotion =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

  if (!prefersReducedMotion) {
    // Use Web Animations API for rotation
    spinner.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], {
      duration: 600,
      iterations: Infinity,
      easing: "linear",
    })
  } else {
    // For reduced motion, keep the spinner static but preserve the brand
    // segment so the loading state remains visible without animation.
    spinner.style.borderTopColor = "var(--rf-brand)"
  }

  // Calculate position - vertically centered relative to the element
  const rect = element.getBoundingClientRect()
  const scrollX = window.scrollX
  const scrollY = window.scrollY
  const spinnerSize = 16 // 10px + 3px border * 2

  // Vertically center for all element types
  const top = rect.top + scrollY + (rect.height - spinnerSize) / 2
  // Where the text ends, not where it starts.
  const isRtl = window.getComputedStyle(element).direction === "rtl"
  const left = scrollX + (isRtl ? rect.left + 8 : rect.right - spinnerSize - 8)

  spinner.style.top = `${top}px`
  spinner.style.left = `${left}px`

  document.body.appendChild(spinner)

  // Return cleanup function
  return () => {
    spinner.remove()
  }
}

/**
 * Set text content with undo support using execCommand.
 * This allows Ctrl+Z to restore the original text.
 */
function setTextWithUndo(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLElement,
  text: string,
) {
  element.focus()

  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    // Select all text in input/textarea
    element.select()
    document.execCommand("insertText", false, text)
    element.dispatchEvent(new Event("input", { bubbles: true }))
    return
  }

  if (element.isContentEditable) {
    window.postMessage({ type: INPUT_REPLACE_REQUEST_TYPE, text }, window.location.origin)
  }
}

/**
 * A Built-in AI refusal is a state the user can act on, not a defect: without a word the
 * spinner just appears and disappears and the feature reads as broken. A guest is asked to
 * log in and a spent pool to upgrade (Ultra's to buy a credit pack), whether the status
 * check refused before the request or the server during it; either can instead switch to
 * machine translation and trigger it again. Any other hosted denial, and Ultra's spent pool
 * when it may not buy a pack, says so in a toast. So
 * does a Built-in AI call that failed, with its request id for the user to report it by.
 */
async function reportInputTranslationFailure(error: unknown): Promise<void> {
  const prompted = await promptForBuiltInAiRefusal(error, {
    feature: "inputTranslation",
    analyticsFeature: ANALYTICS_FEATURE.INPUT_TRANSLATION,
    trigger: "user",
  })
  if (prompted) {
    return
  }
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof HostedAiProviderUnavailableError || getBuiltInAiRefusalKind(error)) {
    toastManager.add({ type: "error", title: message, id: HOSTED_UNAVAILABLE_TOAST_ID })
    return
  }
  const requestId = getBuiltInAiRequestId(error)
  if (requestId) {
    toastManager.add({
      type: "error",
      title: i18n.t("translation.inputTranslationFailed"),
      description: createElement(BuiltInAiErrorToastDescription, { message, requestId }),
      id: FAILED_TOAST_ID,
    })
  }
}

/**
 * The text field the keys go to, or null. Never a password field: what is in one must not
 * leave it, and its keys are left alone.
 */
function getFocusedField(): HTMLInputElement | HTMLTextAreaElement | HTMLElement | null {
  const activeElement = getDeepActiveElement()
  if (activeElement instanceof HTMLInputElement) {
    return activeElement.type === "password" ? null : activeElement
  }
  if (
    activeElement instanceof HTMLTextAreaElement ||
    (activeElement instanceof HTMLElement && activeElement.isContentEditable)
  ) {
    return activeElement
  }
  return null
}

export function useInputTranslation() {
  const inputTranslationConfig = useAtomValue(configFieldsAtomMap.inputTranslation)
  const providersConfig = useAtomValue(configFieldsAtomMap.providersConfig)
  const spaceTimestampsRef = useRef<number[]>([])
  const isTranslatingRef = useRef(false)

  const handleTranslation = useCallback(
    async (
      element: HTMLInputElement | HTMLTextAreaElement | HTMLElement,
      trigger: InputTranslationHotkey,
    ) => {
      if (isTranslatingRef.current) return

      // Get the text content based on element type
      let text: string
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        text = element.value
      } else if (element.isContentEditable) {
        text = readEditableText(element)
      } else {
        return
      }

      text = text.trim()

      // Two of the three spaces reached the field. An input or textarea loses them now
      // (execCommand works reliably there); a contenteditable gets one replacement after
      // translation returns, because rich text editors can't be updated reliably from the
      // isolated world. A custom shortcut typed nothing, so the field stays as it is.
      if (
        trigger === "tripleSpace" &&
        (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
      ) {
        setTextWithUndo(element, text)
      }

      if (!text) {
        return
      }

      // A provider deleted or turned off (here, or on a synced device) asks
      // for a new choice, as page translation does.
      const provider = resolveProviderRefForCapability(
        "inputTranslation",
        providersConfig,
        inputTranslationConfig.providerId,
      )
      if (!isUsableProviderRef(provider)) {
        toastProviderNeedsReselect(provider)
        return
      }

      // Determine fromLang and toLang, possibly swapped if cycle is enabled
      let fromLang = inputTranslationConfig.fromLang
      let toLang = inputTranslationConfig.toLang

      if (inputTranslationConfig.enableCycle) {
        const wasSwapped = getLastCycleSwapped()
        if (wasSwapped) {
          // Already swapped last time, use original direction
          setLastCycleSwapped(false)
        } else {
          // Swap direction
          ;[fromLang, toLang] = [toLang, fromLang]
          setLastCycleSwapped(true)
        }
      }

      isTranslatingRef.current = true

      // Show spinner near the input element
      const hideSpinner = showSpinner(element)

      // Store original text to detect if user edited during translation
      const originalText = text
      const analyticsContext = createFeatureUsageContext(
        ANALYTICS_FEATURE.INPUT_TRANSLATION,
        ANALYTICS_SURFACE.INPUT_TRANSLATION,
      )
      let providerAnalytics = UNKNOWN_FEATURE_PROVIDER
      let targetLanguage: LanguageTag | undefined

      try {
        // Capability-resolved so Built-in AI is not reported as unknown.
        providerAnalytics = classifyResolvedProvider(provider)
        const translatedText = await translateTextForInput(text, fromLang, toLang, (resolved) => {
          targetLanguage = resolved
        })
        if (targetLanguage) {
          void trackFeatureUsed({
            ...analyticsContext,
            ...providerAnalytics,
            char_count: text.length,
            target_language: targetLanguage,
            outcome: "success",
          })
        }

        // Check if element content changed during translation (user input)
        let currentText: string
        if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
          currentText = element.value
        } else if (element.isContentEditable) {
          currentText = readEditableText(element)
        } else {
          currentText = originalText
        }

        // Only apply translation if content hasn't changed during async operation
        if (element.isConnected && currentText.trim() === originalText && translatedText) {
          setTextWithUndo(element, translatedText)
        }
      } catch (error) {
        if (targetLanguage) {
          void trackFeatureUsed({
            ...analyticsContext,
            ...providerAnalytics,
            char_count: text.length,
            target_language: targetLanguage,
            outcome: "failure",
            failure_reason: classifyFailureReason(error),
          })
        }
        void reportInputTranslationFailure(error)
        log.error("Input translation failed", { error })
      } finally {
        hideSpinner()
        isTranslatingRef.current = false
      }
    },
    [
      inputTranslationConfig.fromLang,
      inputTranslationConfig.toLang,
      inputTranslationConfig.enableCycle,
      inputTranslationConfig.providerId,
      providersConfig,
    ],
  )

  useEffect(() => {
    const { enabled, hotkey, shortcut, timeThreshold } = inputTranslationConfig
    if (!enabled) return undefined

    const customShortcut =
      hotkey === "custom" && !isShortcutEmpty(shortcut) && isValidShortcut(shortcut)
        ? (shortcut as HotkeyChord)
        : null
    if (hotkey === "custom" && !customShortcut) return undefined

    const handleKeyDown = (event: KeyboardEvent) => {
      if (customShortcut) {
        if (!matchesKeyboardEvent(event, customShortcut)) return
        const field = getFocusedField()
        if (!field) return
        // Kept from the page, as Read Frog's other shortcuts are, and from the field: on a
        // Mac, Option with a letter types a character. A held key's repeats are kept too,
        // but translate nothing.
        event.preventDefault()
        event.stopImmediatePropagation()
        if (!event.repeat) void handleTranslation(field, "custom")
        return
      }

      // Only process space key
      if (event.key !== SPACE_KEY) {
        // Reset on any other key
        spaceTimestampsRef.current = []
        return
      }

      const activeElement = getFocusedField()
      if (!activeElement) {
        spaceTimestampsRef.current = []
        return
      }

      const now = Date.now()
      const timestamps = spaceTimestampsRef.current

      // Remove timestamps older than threshold
      while (timestamps.length > 0 && now - timestamps[0]! > timeThreshold * (TRIGGER_COUNT - 1)) {
        timestamps.shift()
      }

      // Add current timestamp
      timestamps.push(now)

      // Check if we have enough rapid presses
      if (timestamps.length >= TRIGGER_COUNT) {
        // Check if all presses are within the time threshold
        const allWithinThreshold = timestamps.every((ts, i) => {
          if (i === 0) return true
          return ts - timestamps[i - 1]! <= timeThreshold
        })

        if (allWithinThreshold) {
          event.preventDefault()
          spaceTimestampsRef.current = []
          void handleTranslation(activeElement, "tripleSpace")
        }
      }
    }

    // On the window in the capture phase, ahead of the page's own listeners, so a custom
    // shortcut never reaches an editor's handler, and a page stopping a key on the way
    // cannot hide it.
    window.addEventListener("keydown", handleKeyDown, { capture: true })
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true })
    }
  }, [inputTranslationConfig, handleTranslation])
}
