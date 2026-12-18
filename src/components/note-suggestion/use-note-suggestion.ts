import type { LLMProviderConfig } from "@read-frog/providers"
import type { FeatureProviderAnalytics } from "@/types/analytics"
import type { BackgroundStreamNoteSuggestionSerializablePayload } from "@/types/background-stream"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { FeatureId } from "@/utils/features"
import type { ValidatedNoteSuggestion } from "@/utils/note-suggestion/types"
import type { PageSource } from "@/utils/page-source"
import type { ProviderRefForCapability } from "@/utils/providers/provider-registry"
import {
  getProviderOptionsWithOverride,
  getTopLevelReasoning,
  isCustomModelOnlyProvider,
  resolveModelId,
} from "@read-frog/providers"
import { useAtomValue } from "jotai"
import { useCallback, useRef, useState } from "react"
import { isAbortError } from "@/components/ui/selection-popover/inline-error"
import { classifyResolvedProvider } from "@/utils/analytics-provider"
import { configAtom } from "@/utils/atoms/config"
import { configSyncLockedAtom, isLockedAction } from "@/utils/config-sync/locked"
import { streamBackgroundNoteSuggestion } from "@/utils/content-script/background-stream-client"
import { STREAM_PORT_DISCONNECTED_MESSAGE } from "@/utils/content-script/port-streaming"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { resolveNoteSuggestionAction } from "@/utils/custom-actions"
import { isFeatureOn } from "@/utils/features"
import { getHostedAiModelVerdict } from "@/utils/hosted-ai/status"
import { createLogger } from "@/utils/logging/logger"
import { noteSuggestionEnvelopeSchema } from "@/utils/note-suggestion/types"
import { validateNoteSuggestion } from "@/utils/note-suggestion/validate"
import { readPageSource } from "@/utils/page-source"
import { fetchHostedAiStatus } from "@/utils/providers/provider-ref"
import { buildNoteSuggestionPrompts } from "./prompt"

const log = createLogger("components/note-suggestion/use-note-suggestion")

/**
 * A preset service the user has set no key for. Some of them send a request without one rather
 * than fail (IF API, which fresh installs suggest with, does), which would hand the selection and
 * the page to a service the user never set up. Ollama and custom endpoints are the user's own
 * servers, which may need no key.
 */
function lacksItsKey(config: LLMProviderConfig): boolean {
  return (
    !config.apiKey?.trim() &&
    config.provider !== "ollama" &&
    !isCustomModelOnlyProvider(config.provider)
  )
}

export type NoteSuggestionProviderRef = ProviderRefForCapability<"noteSuggestion">

/** The switches that turn suggestions on: one for the selection popover, one for the hub. */
export type NoteSuggestionFeature = Extract<
  FeatureId,
  "selectionToolbar.translate.noteSuggestion" | "translationHub.noteSuggestion"
>

export interface NoteSuggestionSessionResult {
  /**
   * The translation it was made for: popoverSessionKey:translateRequestKey:rerunNonce in the
   * selection popover, the request's timestamp in the translation hub.
   */
  sessionKey: string
  validated: ValidatedNoteSuggestion
  /** The configured Note suggestion action as of fire time. */
  actionSnapshot: SelectionToolbarCustomAction
  /** When the request was fired (for latency analytics). */
  firedAt: number
  /** Analytics classification of the provider that generated this suggestion. */
  analyticsProvider: FeatureProviderAnalytics
}

export interface NoteSuggestionFireInput {
  sessionKey: string
  selectionText: string
  /**
   * The selection as a custom action run saves it (normalizeSelectedText),
   * which every note keeps in the action's selection fields. selectionText is
   * prepared for translation and may have lost a few invisible characters.
   */
  savedSelectionText: string
  paragraphsText: string
  /** English name of the target language. */
  targetLangName: string
  webTitle: string
  /** Where {{webUrl}} and {{webContent}} come from. */
  page: PageSource
  /**
   * The suggestion's own resolved provider (config.selectionToolbar
   * .noteSuggestion.providerId) — local guaranteed enabled + LLM by the
   * caller; system refs are availability-gated inside via hosted status.
   */
  provider: NoteSuggestionProviderRef
}

/**
 * Owns the "guess you want to save" AI request lifecycle, running on the save
 * suggestion's own provider — a local LLM or hosted Built-in AI. Fired when a
 * translation run starts; the selection popover shows the card only after its
 * translation finishes, the hub as soon as the result arrives. Every eligible
 * fire attempts a request (no failure backoff — selection translation is
 * human-paced, and a failed LLM call is near-free): failures are silent, at
 * most once per session key. The one pre-request gate is hosted status: a
 * Built-in provider whose tier is explicitly unavailable (not signed in, needs
 * Ultra, quota exhausted, service down) skips without issuing the doomed
 * stream call. A valid response with zero notes is a success (nothing worth
 * saving) that renders no card.
 */
export function useNoteSuggestion(feature: NoteSuggestionFeature) {
  const config = useAtomValue(configAtom)
  const [suggestion, setSuggestion] = useState<NoteSuggestionSessionResult | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  // Sets rather than single slots so an A→B→A key round-trip inside one
  // popover (e.g. peeking at another target language) neither re-fires a
  // completed request nor double-counts the shown analytics event. The
  // popover clears them when it closes (resetSession); the hub never does,
  // and adds a key per translation.
  const completedSessionKeysRef = useRef<Set<string>>(new Set())
  const shownSessionKeysRef = useRef<Set<string>>(new Set())
  const latestRef = useRef(config)
  // oxlint-disable-next-line react/refs -- latest-value ref: writing it during render is what keeps callbacks in sync
  latestRef.current = config
  const lockedRecords = useAtomValue(configSyncLockedAtom)
  const latestLockedRef = useRef(lockedRecords)
  // oxlint-disable-next-line react/refs -- latest-value ref, as above
  latestLockedRef.current = lockedRecords

  const cancel = useCallback(() => {
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
  }, [])

  const resetSession = useCallback(() => {
    cancel()
    completedSessionKeysRef.current.clear()
    shownSessionKeysRef.current.clear()
    setSuggestion(null)
  }, [cancel])

  /** Returns true only the first time it is called for a session. */
  const markShownOnce = useCallback((sessionKey: string) => {
    if (shownSessionKeysRef.current.has(sessionKey)) {
      return false
    }
    shownSessionKeysRef.current.add(sessionKey)
    return true
  }, [])

  const maybeFire = useCallback(
    (input: NoteSuggestionFireInput) => {
      const currentConfig = latestRef.current
      // Off with its parent too: while selection translation is off, the translation the
      // context menu opens goes without suggestions, as the toolbar's would.
      if (!isFeatureOn(currentConfig, feature)) {
        return
      }
      if (completedSessionKeysRef.current.has(input.sessionKey)) {
        return
      }
      if (abortControllerRef.current) {
        return
      }
      if (!input.selectionText.trim()) {
        return
      }
      if (input.provider.kind === "local" && lacksItsKey(input.provider.config)) {
        return
      }

      // The picked action may be gone (deleted here or on a synced device),
      // unable to run (its parts disagree), or changed by a newer build, which
      // this one does not run (`locked.ts`): the suggestion stays quiet, like its
      // other failures, until the action is fixed, another is picked on the
      // options page, or the extension updates. Never run, it saves no Notebase
      // connection that no sync would carry.
      const resolvedAction = resolveNoteSuggestionAction(currentConfig.selectionToolbar)
      if (!resolvedAction || isLockedAction(latestLockedRef.current, resolvedAction.id)) {
        return
      }
      const actionSnapshot = structuredClone(resolvedAction)

      const abortController = new AbortController()
      abortControllerRef.current = abortController
      const { signal } = abortController
      const firedAt = Date.now()
      const provider = input.provider

      const run = async () => {
        if (signal.aborted) {
          return
        }

        if (provider.kind === "system") {
          // A background auto-fire feature must not hammer a model the account
          // cannot use: skip silently on any explicit verdict against it —
          // durable facts (sign-in, plan) and reported runtime state (quota
          // exhausted, the model unable to run) alike, since nobody is watching
          // to act on the error and status is far cheaper than a doomed stream
          // call. Fail open when status itself is unreachable — the run surfaces
          // any real error, which `fetchHostedAiStatus` already does; going
          // through it also shares the request with whatever else resolves a
          // hosted ref at the same moment, since one status response covers
          // every feature.
          const status = await fetchHostedAiStatus()
          if (signal.aborted) {
            return
          }
          const verdict = getHostedAiModelVerdict(status, "noteSuggestion", provider.model)
          if (verdict.kind === "blocked" || verdict.kind === "unavailable") {
            log.debug("Skipped: model unavailable", {
              model: provider.model,
              verdict: verdict.kind,
              unavailableReason:
                verdict.kind === "blocked" ? verdict.tierStatus.unavailableReason : null,
            })
            completedSessionKeysRef.current.add(input.sessionKey)
            return
          }
        }

        const webPageContext = await readPageSource(input.page)
        if (signal.aborted) {
          return
        }

        // Prompt construction and semantic validation share the exact action
        // snapshot captured synchronously when this request fired.
        const { systemPrompt, prompt, diagnostics } = buildNoteSuggestionPrompts({
          selection: input.selectionText,
          paragraphs: input.paragraphsText,
          targetLanguage: input.targetLangName,
          webTitle: input.webTitle,
          webUrl: webPageContext?.url ?? window.location.href,
          webContent: webPageContext?.webContent ?? "",
          action: actionSnapshot,
          envelopeContract: provider.kind === "system" ? "hosted" : "local",
        })

        const payload: BackgroundStreamNoteSuggestionSerializablePayload =
          provider.kind === "system"
            ? {
                providerId: provider.id,
                requestId: getRandomUUID(),
                instructions: systemPrompt,
                prompt,
                builtInAiDiagnostics: { ...diagnostics, meta: { v: 1 } },
              }
            : {
                providerId: provider.id,
                instructions: systemPrompt,
                prompt,
                providerOptions: getProviderOptionsWithOverride(
                  resolveModelId(provider.config.model) ?? "",
                  provider.config.provider,
                  provider.config.providerOptions,
                  getTopLevelReasoning(provider.config),
                ),
                reasoning: getTopLevelReasoning(provider.config),
                temperature: provider.config.temperature,
              }

        const snapshot = await streamBackgroundNoteSuggestion(payload, { signal })
        if (signal.aborted) {
          return
        }

        const envelope = noteSuggestionEnvelopeSchema.safeParse(snapshot.output)

        completedSessionKeysRef.current.add(input.sessionKey)

        // The prompt sanctions an empty notes array ("truly nothing worth
        // saving"): the provider worked correctly, it just renders no card.
        if (envelope.success && envelope.data.notes.length === 0) {
          return
        }

        const validated = envelope.success
          ? validateNoteSuggestion({
              envelope: envelope.data,
              action: actionSnapshot,
              selection: input.savedSelectionText,
            })
          : null

        if (!validated) {
          log.info("Discarded schema/semantically invalid suggestion output")
          return
        }

        setSuggestion({
          sessionKey: input.sessionKey,
          validated,
          actionSnapshot,
          firedAt,
          analyticsProvider: classifyResolvedProvider(provider),
        })
      }

      void run()
        .catch((error: unknown) => {
          if (isAbortError(error) || signal.aborted) {
            return
          }

          // A dropped background port (service worker restart, extension
          // reload) is an infrastructure hiccup, not the provider's fault:
          // treat it like an abort so it does not block a later attempt for
          // this session.
          if (error instanceof Error && error.message === STREAM_PORT_DISCONNECTED_MESSAGE) {
            log.debug("Suggestion stream port disconnected", { error })
            return
          }

          completedSessionKeysRef.current.add(input.sessionKey)
          log.warn("Suggestion request failed", { error })
        })
        .finally(() => {
          if (abortControllerRef.current === abortController) {
            abortControllerRef.current = null
          }
        })
    },
    [feature],
  )

  return {
    suggestion,
    maybeFire,
    cancel,
    resetSession,
    markShownOnce,
  }
}
