import type { LanguageTag } from "@read-frog/definitions"
import type { AISDKReasoning } from "@read-frog/providers"
import type { JSONValue } from "ai"
import type { FeatureProviderAnalytics, SurfaceByFeature } from "@/types/analytics"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { BuiltInAiPromptDiagnostics } from "@/utils/hosted-ai/diagnostics"
import type { CustomActionProviderRef } from "@/utils/providers/provider-registry"
import {
  getProviderOptionsWithOverride,
  getTopLevelReasoning,
  resolveModelId,
} from "@read-frog/providers"
import { classifyResolvedProvider } from "@/utils/analytics-provider"
import {
  getModelOutputFields,
  getSelectionOutputValues,
  isBuiltInActionId,
} from "@/utils/constants/custom-action"
import {
  buildSelectionToolbarCustomActionSystemPrompt,
  countSelectionToolbarCustomActionPromptParts,
  replaceSelectionToolbarCustomActionPromptTokens,
} from "@/utils/custom-action-prompt"

// What a run of a custom action asks its model. Kept apart from the run itself
// (custom-action-execution.ts), which needs a page: Chat tries an action from
// the background, where there is none.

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
    builtInAction?: boolean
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
      ...(provider.kind === "system" && {
        builtInAiReasoningUse: action.id,
        builtInAction: isBuiltInActionId(action.id),
      }),
    },
  }
}
