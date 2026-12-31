import type { PageWord } from "@read-frog/definitions"
import type { useStore } from "jotai"
import type { SelectionToolbarInlineError } from "@/components/ui/selection-popover/inline-error"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { CustomActionProviderRef } from "@/utils/providers/provider-registry"
import { storage } from "#imports"
import { toastManager } from "@/components/ui/base-ui/toast"
import { createSelectionToolbarRuntimeError } from "@/components/ui/selection-popover/inline-error"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_SYNC_LOCKED_ITEM, isLockedAction } from "@/utils/config-sync/locked"
import {
  buildCustomActionExecutionPlan,
  runCustomActionExecution,
} from "@/utils/custom-action-execution"
import { buildCustomActionExecutionRequest } from "@/utils/custom-action-request"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { getErrorActionToastProps } from "@/utils/error-action-toast"
import { isExtensionContextInvalidatedError } from "@/utils/error/extension-context"
import { getBuiltInAiRefusalKind } from "@/utils/hosted-ai/refusal"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { buildCustomActionOptionsRoute, buildProviderConfigRoute } from "@/utils/navigation"
import { givenPageContext } from "@/utils/page-source"
import {
  HostedAiProviderUnavailableError,
  requireHostedAiModel,
} from "@/utils/providers/provider-ref"
import { resolveProviderRefForCapability } from "@/utils/providers/provider-registry"
import { SavingStopped } from "./stop"

const BLOCKED_TOAST_ID = "save-words-blocked"

/** An answer's values by the names of the Dictionary's fields. */
export type DictionaryAnswer = Record<string, unknown>

export interface LookUp {
  /** What the answer depends on: the word in its place, and the Dictionary as it is set up. */
  key: string
  run: () => Promise<DictionaryAnswer>
}

export interface Dictionary {
  action: SelectionToolbarCustomAction
  prepareLookUp: (word: PageWord) => LookUp
}

/** What the Dictionary's card says of the error, with the way to the setting that mends it. */
function showBlockedToast(
  { title, description, action }: SelectionToolbarInlineError,
  settings?: { label: string; route: `/${string}` },
) {
  toastManager.add({
    id: BLOCKED_TOAST_ID,
    type: "error",
    title,
    description,
    ...(action
      ? { actionProps: getErrorActionToastProps(action, BLOCKED_TOAST_ID) }
      : settings && {
          actionProps: {
            children: settings.label,
            onClick: () => {
              toastManager.close(BLOCKED_TOAST_ID)
              void sendMessage("openOptionsPage", { route: settings.route })
            },
          },
        }),
  })
}

/** Whether a failed look-up says that the others would fail too. Null where it says nothing. */
function toStop(error: unknown, provider: CustomActionProviderRef): SavingStopped | null {
  const reason = classifyFailureReason(error)
  const refusal = getBuiltInAiRefusalKind(error)
  if (refusal) {
    return refusal === "logIn"
      ? new SavingStopped("signIn", "auth_required")
      : new SavingStopped("quota", "quota_exceeded")
  }

  const inlineError = createSelectionToolbarRuntimeError("customAction", error)
  // Only a reload of the page helps, and it can't open the settings either.
  if (isExtensionContextInvalidatedError(error)) {
    return new SavingStopped("blocked", reason, () => showBlockedToast(inlineError))
  }
  const isAboutKey = reason === "missing_api_key" || reason === "provider_auth"
  const isBlocked =
    isAboutKey ||
    reason === "precheck" ||
    reason === "tier_restricted" ||
    error instanceof HostedAiProviderUnavailableError ||
    // The model is out: the error comes with the way to another one.
    (reason === "provider_error" && inlineError.action !== undefined)
  if (!isBlocked) return null
  return new SavingStopped("blocked", reason, () =>
    showBlockedToast(inlineError, {
      label: i18n.t("connectedApps.toast.goSettings"),
      route: buildProviderConfigRoute(provider.id, { highlightApiKey: isAboutKey }),
    }),
  )
}

/**
 * The built-in Dictionary as the reader has it set up, whether or not they have it switched on.
 * Rejects with what stops it, as far as that can be told without paying for an answer.
 */
export async function openDictionary(store: ReturnType<typeof useStore>): Promise<Dictionary> {
  const { language, selectionToolbar, providersConfig } = store.get(configAtom)
  const action = getBuiltInDictionaryAction(selectionToolbar)
  const provider = resolveProviderRefForCapability(
    "customAction",
    providersConfig,
    action.providerId,
  )
  const locked = await storage.getItem<string[]>(CONFIG_SYNC_LOCKED_ITEM)
  const needsUpdate = isLockedAction(new Set(locked ?? []), action.id)
  const plan = (text: string, sentence: string, { url, title }: PageWord["origin"]) =>
    buildCustomActionExecutionPlan(
      { language, action, provider, needsUpdate },
      text.trim(),
      sentence,
      givenPageContext({ kind: "given", title, url, content: "" }),
    )

  // Any word will do: what is wrong with the setup is wrong for them all.
  const { error: setupError } = plan("word", "word", { url: "", title: "" })
  if (setupError || !provider) {
    throw new SavingStopped(
      "blocked",
      "precheck",
      () =>
        setupError &&
        showBlockedToast(setupError, {
          label: i18n.t("action.openCustomActions"),
          route: buildCustomActionOptionsRoute(action.id),
        }),
    )
  }
  if (provider.kind === "system") {
    await requireHostedAiModel(provider, "customAction").catch((unavailable: unknown) => {
      throw toStop(unavailable, provider) ?? unavailable
    })
  }

  return {
    action,
    prepareLookUp: ({ text, sentence, origin }) => {
      const { executionContext } = plan(text, sentence, origin)
      if (!executionContext) throw new Error("Nothing to look up")
      const request = buildCustomActionExecutionRequest({
        analyticsSurface: ANALYTICS_SURFACE.WEBSITE,
        executionContext,
      })
      const run = async () => {
        try {
          const { output } = await runCustomActionExecution(request)
          if (!output) throw new Error("No answer")
          return output
        } catch (error) {
          throw toStop(error, provider) ?? error
        }
      }
      return { key: request.key, run }
    },
  }
}
