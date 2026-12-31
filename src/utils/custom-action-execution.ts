import type { SelectionToolbarInlineError } from "@/components/ui/selection-popover/inline-error"
import type {
  BackgroundStructuredObjectStreamSnapshot,
  ThinkingSnapshot,
} from "@/types/background-stream"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type {
  CustomActionExecutionContext,
  CustomActionExecutionRequest,
} from "@/utils/custom-action-request"
import type { CachedWebPageContext } from "@/utils/host/translate/webpage-context"
import type { CustomActionProviderRef } from "@/utils/providers/provider-registry"
import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"
import {
  createSelectionToolbarPrecheckError,
  isAbortError,
} from "@/components/ui/selection-popover/inline-error"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { isCustomActionConsistent } from "@/types/config/selection-toolbar"
import { createFeatureUsageContext, trackFeatureUsed } from "@/utils/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { withSelectionOutputValues } from "@/utils/constants/custom-action"
import { streamBackgroundStructuredObject } from "@/utils/content-script/background-stream-client"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { truncateContextTextForCustomAction } from "@/utils/custom-action-prompt"

// One run of a custom action, from the settings and the text to the answer: for the card, which
// shows it as it comes (`useCustomActionExecution`), and for the words a page of readfrog.app
// has saved, which show nothing.

export interface SelectionToolbarCustomActionRequestSlice {
  language: Config["language"]
  action: SelectionToolbarCustomAction | null
  provider: CustomActionProviderRef | null
  /** Made or changed by a newer version on another device: it cannot run here until an update. */
  needsUpdate?: boolean
}

interface CustomActionExecutionPlan {
  error: SelectionToolbarInlineError | null
  executionContext: CustomActionExecutionContext | null
}

export function buildCustomActionExecutionPlan(
  customActionRequest: SelectionToolbarCustomActionRequestSlice,
  cleanSelection: string,
  contextText: string,
  webPageContext?: CachedWebPageContext | null,
): CustomActionExecutionPlan {
  const action = customActionRequest.action

  if (!action) {
    return {
      error: createSelectionToolbarPrecheckError("customAction", "actionUnavailable"),
      executionContext: null,
    }
  }

  if (customActionRequest.needsUpdate) {
    return {
      error: createSelectionToolbarPrecheckError("customAction", "actionNeedsUpdate"),
      executionContext: null,
    }
  }

  // An action whose parts disagree (two output fields of one name, say) is
  // kept as it is, but cannot run until it is fixed.
  if (!isCustomActionConsistent(action)) {
    return {
      error: createSelectionToolbarPrecheckError("customAction", "actionInvalid"),
      executionContext: null,
    }
  }

  if (!cleanSelection) {
    return {
      error: createSelectionToolbarPrecheckError("customAction", "missingSelection"),
      executionContext: null,
    }
  }

  const provider = customActionRequest.provider
  if (!provider) {
    return {
      error: createSelectionToolbarPrecheckError("customAction", "providerUnavailable"),
      executionContext: null,
    }
  }

  if (provider.kind === "local" && !provider.config.enabled) {
    return {
      error: createSelectionToolbarPrecheckError("customAction", "providerDisabled"),
      executionContext: null,
    }
  }

  if (webPageContext === undefined) {
    return {
      error: null,
      executionContext: null,
    }
  }

  return {
    error: null,
    executionContext: {
      action,
      provider,
      targetCode: customActionRequest.language.targetCode,
      promptTokens: {
        selection: cleanSelection,
        paragraphs: truncateContextTextForCustomAction(contextText || cleanSelection),
        targetLanguage: LANGUAGE_ENGLISH_NAMES[customActionRequest.language.targetCode],
        webTitle: webPageContext?.webTitle ?? getSourceDocumentTitle(),
        webUrl: webPageContext?.url ?? window.location.href,
        webContent: webPageContext?.webContent || "",
      },
    },
  }
}

export interface CustomActionAnswer {
  /** By field name. */
  output: Record<string, unknown> | null
  thinking: ThinkingSnapshot
}

/**
 * Runs the request, with the fields the selection fills in every answer. Rejects as the stream
 * does. An aborted run is no use of the feature.
 */
export async function runCustomActionExecution(
  request: CustomActionExecutionRequest,
  {
    signal,
    onChunk,
  }: {
    signal?: AbortSignal
    onChunk?: (partial: CustomActionAnswer) => void
  } = {},
): Promise<CustomActionAnswer> {
  const usage = {
    ...createFeatureUsageContext(ANALYTICS_FEATURE.CUSTOM_AI_ACTION, request.analytics.surface),
    action_id: request.analytics.actionId,
    action_name: request.analytics.actionName,
    ...request.analytics.provider,
  }
  const withSelection = ({
    output,
    thinking,
  }: BackgroundStructuredObjectStreamSnapshot): CustomActionAnswer => ({
    output: withSelectionOutputValues(output, request.selectionValues),
    thinking,
  })
  try {
    const answer = await streamBackgroundStructuredObject(
      { ...request.payload, requestId: getRandomUUID() },
      { signal, onChunk: (partial) => onChunk?.(withSelection(partial)) },
    )
    if (!signal?.aborted) void trackFeatureUsed({ ...usage, outcome: "success" })
    return withSelection(answer)
  } catch (error) {
    if (!signal?.aborted && !isAbortError(error)) {
      void trackFeatureUsed({
        ...usage,
        outcome: "failure",
        failure_reason: classifyFailureReason(error),
      })
    }
    throw error
  }
}
