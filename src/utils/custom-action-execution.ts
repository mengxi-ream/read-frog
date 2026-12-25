import type { LanguageTag } from "@read-frog/definitions"
import type { AISDKReasoning } from "@read-frog/providers"
import type { JSONValue } from "ai"
import type { SelectionToolbarInlineError } from "@/components/ui/selection-popover/inline-error"
import type { FeatureProviderAnalytics, SurfaceByFeature } from "@/types/analytics"
import type {
  BackgroundStructuredObjectStreamSnapshot,
  ThinkingSnapshot,
} from "@/types/background-stream"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { CachedWebPageContext } from "@/utils/host/translate/webpage-context"
import type { BuiltInAiPromptDiagnostics } from "@/utils/hosted-ai/diagnostics"
import type { CustomActionProviderRef } from "@/utils/providers/provider-registry"
import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"
import {
  getProviderOptionsWithOverride,
  getTopLevelReasoning,
  resolveModelId,
} from "@read-frog/providers"
import {
  createSelectionToolbarPrecheckError,
  isAbortError,
} from "@/components/ui/selection-popover/inline-error"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { isCustomActionConsistent } from "@/types/config/selection-toolbar"
import { createFeatureUsageContext, trackFeatureUsed } from "@/utils/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { classifyResolvedProvider } from "@/utils/analytics-provider"
import {
  getModelOutputFields,
  getSelectionOutputValues,
  isBuiltInActionId,
  withSelectionOutputValues,
} from "@/utils/constants/custom-action"
import { streamBackgroundStructuredObject } from "@/utils/content-script/background-stream-client"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import {
  buildSelectionToolbarCustomActionSystemPrompt,
  countSelectionToolbarCustomActionPromptParts,
  replaceSelectionToolbarCustomActionPromptTokens,
  truncateContextTextForCustomAction,
} from "@/utils/custom-action-prompt"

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
export interface CustomActionExecutionContext {
  action: SelectionToolbarCustomAction
  provider: CustomActionProviderRef
  // The target language the run asks for; promptTokens.targetLanguage names it.
  targetCode: LanguageTag
  promptTokens: {
    selection: string
    paragraphs: string
    targetLanguage: string
    webTitle: string
    webUrl: string
    webContent: string
  }
}

interface CustomActionExecutionPlan {
  error: SelectionToolbarInlineError | null
  executionContext: CustomActionExecutionContext | null
}

export interface CustomActionExecutionRequest {
  analytics: {
    provider: FeatureProviderAnalytics
    actionId: string
    actionName: string
    surface: SurfaceByFeature["custom_ai_action"]
  }
  key: string
  // Each selection field's value: the run's selection, put into every answer
  // so the result shows it and "save to notebase" keeps it.
  selectionValues: Record<string, string>
  payload: {
    outputSchema: Array<{
      name: string
      type: SelectionToolbarCustomAction["outputSchema"][number]["type"]
    }>
    prompt: string
    providerId: string
    providerOptions?: Record<string, Record<string, JSONValue>>
    reasoning?: AISDKReasoning
    instructions: string
    temperature?: number
    builtInAiDiagnostics?: BuiltInAiPromptDiagnostics
  }
}

function normalizeExecutionKeyValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(normalizeExecutionKeyValue)
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, nestedValue]) => nestedValue !== undefined)
        .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
        .map(([key, nestedValue]) => [key, normalizeExecutionKeyValue(nestedValue)]),
    )
  }

  return value
}

function stringifyExecutionRequestKey(value: Record<string, unknown>) {
  return JSON.stringify(normalizeExecutionKeyValue(value))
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

export function buildCustomActionExecutionRequest({
  analyticsSurface,
  executionContext,
  popoverSessionKey = 0,
  rerunNonce = 0,
}: {
  analyticsSurface: SurfaceByFeature["custom_ai_action"]
  executionContext: CustomActionExecutionContext
  popoverSessionKey?: number
  rerunNonce?: number
}): CustomActionExecutionRequest {
  const { action, provider, promptTokens } = executionContext
  // A selection field is never asked of the model: neither its contract nor
  // its schema names it.
  const modelFields = getModelOutputFields(action.outputSchema)
  const systemPrompt = buildSelectionToolbarCustomActionSystemPrompt(
    action.systemPrompt,
    promptTokens,
    modelFields,
  )
  const prompt = replaceSelectionToolbarCustomActionPromptTokens(action.prompt, promptTokens)
  const builtInAiDiagnostics: BuiltInAiPromptDiagnostics | undefined =
    provider.kind === "system"
      ? {
          ...countSelectionToolbarCustomActionPromptParts(
            [action.systemPrompt, ...modelFields.map((field) => field.description), action.prompt],
            promptTokens,
          ),
          meta: { v: 1, builtIn: isBuiltInActionId(action.id) },
        }
      : undefined
  const outputSchema = modelFields.map(({ name, type }) => ({ name, type }))
  const providerKey = provider.kind === "local" ? provider.config.provider : provider.id
  const model = provider.kind === "local" ? provider.config.model : undefined
  const modelName = provider.kind === "local" ? (resolveModelId(provider.config.model) ?? "") : ""
  const reasoning = provider.kind === "local" ? getTopLevelReasoning(provider.config) : undefined
  const providerOptions =
    provider.kind === "local"
      ? getProviderOptionsWithOverride(
          modelName,
          provider.config.provider,
          provider.config.providerOptions,
          reasoning,
        )
      : undefined
  const temperature = provider.kind === "local" ? provider.config.temperature : undefined

  return {
    analytics: {
      provider: classifyResolvedProvider(provider),
      actionId: action.id,
      actionName: action.name,
      surface: analyticsSurface,
    },
    key: stringifyExecutionRequestKey({
      actionId: action.id,
      analyticsSurface,
      model,
      outputSchema: action.outputSchema.map(({ description, name, source, type }) => ({
        description,
        name,
        source,
        type,
      })),
      popoverSessionKey,
      prompt,
      promptTokens,
      provider: providerKey,
      providerId: provider.id,
      providerOptions,
      reasoning,
      rerunNonce,
      instructions: systemPrompt,
      temperature,
    }),
    selectionValues: getSelectionOutputValues(action.outputSchema, promptTokens.selection),
    payload: {
      providerId: provider.id,
      instructions: systemPrompt,
      prompt,
      outputSchema,
      providerOptions,
      reasoning,
      temperature,
      builtInAiDiagnostics,
      // The background runs the action at the level picked for it on the model.
      ...(provider.kind === "system" && { builtInAiReasoningUse: action.id }),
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
