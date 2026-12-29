import type { LocalGenerateTextParams } from "@read-frog/providers"
import type { Instructions, JSONValue, LanguageModel } from "ai"
import type { FeatureProviderAnalytics } from "@/types/analytics"
import type { ContextLimits } from "@/utils/chat/budget"
import type { ChatImageFamily } from "@/utils/chat/images"
import {
  buildLocalGenerateTextParams,
  getBuiltInAiModelId,
  getHostedAiModelName,
  isLLMProviderConfig,
  ProviderSetupError,
  resolveModelId,
} from "@read-frog/providers"
import { getLanguageModelForConfig } from "@read-frog/providers/ai-sdk"
import { BUILT_IN_AI_FEATURE_PROVIDER, classifyProviderConfig } from "@/utils/analytics-provider"
import { hostedChatLimits, OWN_PROVIDER_CHAT_LIMITS } from "@/utils/chat/budget"
import { chatReadsImages, imageFamilyOf } from "@/utils/chat/image-input"
import { getProviderConfigById } from "@/utils/config/helpers"
import { getLocalConfig } from "@/utils/config/storage"
import { PROVIDER_ATTRIBUTION } from "@/utils/constants/providers"
import { i18n } from "@/utils/i18n"
import { isAnthropicModel, toModelInstructions } from "@/utils/providers/prompt-cache"
import { resolveHostedModelRequest } from "../background-stream"
import { createHostedChatModel } from "./hosted-model"
import { readChatPlan } from "./plan"

/** The model a Chat turn runs on, with everything about it that stays the same for the turn. */
export interface ChatModel {
  model: LanguageModel
  /** The name shown under its answers. */
  name: string
  /** The system prompt as this model takes it. */
  instructions: (system: string) => Instructions
  /** What every step is called with besides the conversation. */
  settings: Partial<LocalGenerateTextParams>
  /** What a step may carry. */
  limits: ContextLimits
  /** Whether the model is sent the images of the conversation, or a line in place of each. */
  imageInput: boolean
  /** How the model counts an image, for measuring a step. */
  imageFamily: ChatImageFamily
  /**
   * Names the model and its settings for `contextFingerprint`: a conversation's
   * reasoning goes back to the model only while this is the same. How the
   * model counts tokens, as the conversation learned it, is kept under it too.
   */
  key: string
  builtIn: boolean
  /** How the turn's usage event names what ran it. */
  provider: FeatureProviderAnalytics
}

/**
 * Claude caches a conversation only up to a breakpoint. One set on the request
 * as a whole moves with the conversation by itself: Claude puts it on the last
 * block each step, so no message has to be marked, which would change it.
 */
const ANTHROPIC_AUTOMATIC_CACHE: Record<string, JSONValue> = {
  cacheControl: { type: "ephemeral" },
}

/** Chat's model as the user set it, read when a turn starts. */
export async function resolveChatModel(options: { conversationId: string }): Promise<ChatModel> {
  const config = await getLocalConfig()
  const providerId = config?.chat.providerId
  if (!config || !providerId) {
    throw new ProviderSetupError(i18n.t("sidePanel.chat.errors.noModel"))
  }

  const builtInModelId = getBuiltInAiModelId(providerId)
  if (builtInModelId !== null) {
    const [request, plan] = await Promise.all([
      resolveHostedModelRequest(providerId, "chat", undefined),
      readChatPlan(),
    ])
    return {
      model: createHostedChatModel({
        providerId,
        request,
        conversationId: options.conversationId,
      }),
      name: getHostedAiModelName(request.errorContext.models, builtInModelId),
      // The server sets Claude's cache breakpoints for a Built-in AI step.
      instructions: (system) => system,
      settings: {},
      limits: hostedChatLimits(plan),
      imageInput: chatReadsImages(config, providerId, request.errorContext.models),
      imageFamily: imageFamilyOf(builtInModelId),
      key: JSON.stringify([providerId, request.fields.reasoning ?? null]),
      builtIn: true,
      provider: { ...BUILT_IN_AI_FEATURE_PROVIDER, built_in_ai_model: builtInModelId },
    }
  }

  const providerConfig = getProviderConfigById(config.providersConfig, providerId)
  if (!providerConfig || !isLLMProviderConfig(providerConfig) || !providerConfig.enabled) {
    throw new ProviderSetupError(i18n.t("sidePanel.chat.errors.noModel"))
  }

  const model = getLanguageModelForConfig(providerConfig, PROVIDER_ATTRIBUTION)
  const params = buildLocalGenerateTextParams(providerConfig)
  const settings: LocalGenerateTextParams = isAnthropicModel(model)
    ? {
        ...params,
        providerOptions: {
          ...params.providerOptions,
          anthropic: { ...params.providerOptions?.anthropic, ...ANTHROPIC_AUTOMATIC_CACHE },
        },
      }
    : params

  return {
    model,
    name: providerConfig.name,
    // On Claude the system prompt gets a breakpoint of its own, so a new
    // conversation reads the prompt and the tools back from the last one's.
    instructions: (system) => toModelInstructions([system], model) ?? system,
    settings,
    limits: OWN_PROVIDER_CHAT_LIMITS,
    imageInput: chatReadsImages(config, providerId),
    imageFamily: imageFamilyOf(resolveModelId(providerConfig.model)),
    key: JSON.stringify([
      providerConfig.id,
      providerConfig.provider,
      resolveModelId(providerConfig.model),
      params.reasoning ?? null,
      params.providerOptions ?? null,
    ]),
    builtIn: false,
    provider: classifyProviderConfig(providerConfig),
  }
}
