import type { HostedAiModel } from "@read-frog/providers"
import type { HostedChatPlan } from "./budget"
import type { ChatImageFamily } from "./images"
import type { Config } from "@/types/config/config"
import {
  findHostedAiModel,
  getBuiltInAiModelId,
  isLLMProviderConfig,
  resolveModelId,
} from "@read-frog/providers"
import { getProviderConfigById } from "@/utils/config/helpers"
import { hostedChatLimits, OWN_PROVIDER_CHAT_LIMITS } from "./budget"
import { base64Length, imageTokens } from "./images"

/**
 * Models known to read images, by their ids: the same model goes by much the
 * same id at its maker and at the providers that resell it. A model none of
 * these names is taken to read none, until the user says it does in its
 * provider's settings (`config.chat.imageInput`). One taken to read images
 * that refuses them, or a provider that drops them, fails the turn, and the
 * user can go on without them.
 *
 * Only what is known: the makers' own pages, and for DeepSeek V4.1 Flash a
 * step sent an image and answered from it (2026-12-14). The AI SDK's
 * `deepSeekModelCapabilities` says it reads none, which is out of date.
 */
const READS_IMAGES: readonly RegExp[] = [
  // Claude 3 and every family since; not Claude 2 or Instant.
  /claude-(?:3|haiku|sonnet|opus|fable)/i,
  /gemini/i,
  // GPT-4o, 4.1 and every GPT since; not the open-weight gpt-oss.
  /(?:^|\/)gpt-(?:4o|4\.1|[5-9])/i,
  // Grok 4 and later; not grok-code.
  /grok-[4-9]/i,
  /(?:^|\/)deepseek-(?:v4\.1-)?flash/i,
  /llama-?4|llama-?3\.2-\d+b-vision|llama-v3p2-\d+b-vision/i,
  /pixtral/i,
  /qwen[\d.]*-vl|qwen2-vl|qwen2p5-vl/i,
  /nova-(?:lite|pro|premier)|nova-2-lite/i,
  /command-a-vision/i,
]

/** Whether the model of this id is known to read images. */
export function isKnownToReadImages(modelId: string | undefined): boolean {
  return modelId !== undefined && READS_IMAGES.some((pattern) => pattern.test(modelId))
}

/**
 * Whether Chat sends images to the user's own model: as the user set it for
 * that provider, or else as the model is known.
 */
export function ownModelReadsImages(
  providerId: string,
  modelId: string | undefined,
  overrides: Readonly<Record<string, boolean>> | undefined,
): boolean {
  return overrides?.[providerId] ?? isKnownToReadImages(modelId)
}

/**
 * Whether the server says this Built-in AI model reads images, in its list of
 * models (`inputs`). A server from before images lists every model as reading
 * text only, and with no list at all, no model is taken to read them.
 */
export function hostedModelReadsImages(
  models: readonly HostedAiModel[] | null | undefined,
  modelId: string,
): boolean {
  return findHostedAiModel(models, modelId)?.inputs.includes("image") ?? false
}

/**
 * Whether Chat sends images to the model of this provider: a turn on it is
 * sent them, and the panel takes them. A Built-in AI model goes by the
 * server's list of its models, `models` (`hostedModelReadsImages`).
 */
export function chatReadsImages(
  config: Config,
  providerId = config.chat.providerId,
  models?: readonly HostedAiModel[] | null,
): boolean {
  const builtInModelId = getBuiltInAiModelId(providerId)
  if (builtInModelId !== null) return hostedModelReadsImages(models, builtInModelId)
  const providerConfig = getProviderConfigById(config.providersConfig, providerId)
  if (!providerConfig || !isLLMProviderConfig(providerConfig)) return false
  return ownModelReadsImages(
    providerConfig.id,
    resolveModelId(providerConfig.model),
    config.chat.imageInput,
  )
}

/** What the images of one message may come to (`chatImageAllowance`). */
export interface ChatImageAllowance {
  /** Their bytes, as base64. */
  bytes: number
  /** Their tokens, when there are two or more (`imagesFit`). */
  tokens: number
  /** How the model counts an image. */
  family: ChatImageFamily
}

/** What a Built-in AI model's images go by, besides the config. */
export interface HostedImageContext {
  /** The server's list of its models, with what each reads; null while it could not be had. */
  models: readonly HostedAiModel[] | null | undefined
  /** The plan a conversation is sized for, or null when it could not be read (`hostedChatLimits`). */
  plan: HostedChatPlan | null
}

/**
 * What the images of one message may come to on the model of this provider,
 * as the panel checks before it sends them (`imagesFit`); null for a model
 * that reads none. They may take what a step may carry of images and, two or
 * more, half its tokens, so that the conversation they come in still fits
 * beside them. A Built-in AI model's go by what the server says of it and by
 * the plan (`hosted`).
 */
export function chatImageAllowance(
  config: Config,
  providerId = config.chat.providerId,
  hosted: HostedImageContext = { models: null, plan: null },
): ChatImageAllowance | null {
  if (!chatReadsImages(config, providerId, hosted.models)) return null
  const builtInModelId = getBuiltInAiModelId(providerId)
  const limits = builtInModelId === null ? OWN_PROVIDER_CHAT_LIMITS : hostedChatLimits(hosted.plan)
  const providerConfig = getProviderConfigById(config.providersConfig, providerId)
  const modelId =
    builtInModelId ??
    (providerConfig && isLLMProviderConfig(providerConfig)
      ? resolveModelId(providerConfig.model)
      : undefined)
  return {
    bytes: limits.imageBytes ?? 0,
    tokens: Math.floor((limits.tokens ?? 0) / 2),
    family: imageFamilyOf(modelId),
  }
}

/**
 * Whether images of these sizes, `bytes` as kept, fit in one message. Two or
 * more are held to the allowance's tokens as well. One alone is held to its
 * bytes only: there is none to take off, and one image fits a step on any
 * model. GPT-4o mini counts one at the most, 48,169 tokens when its long side
 * is more than twice its short side and up to about three times, and only the
 * user's own providers offer it, at 80,000 tokens a step; every other model
 * counts one at under 4,000.
 */
export function imagesFit(
  images: readonly { width: number; height: number; bytes: number }[],
  allowance: ChatImageAllowance,
): boolean {
  let bytes = 0
  let tokens = 0
  for (const image of images) {
    bytes += base64Length(image.bytes)
    tokens += imageTokens(allowance.family, image.width, image.height)
  }
  return bytes <= allowance.bytes && (images.length === 1 || tokens <= allowance.tokens)
}

/**
 * How the model of this id counts an image (`imageTokens`). A model of no
 * known family is counted as Claude counts, more than most.
 */
export function imageFamilyOf(modelId: string | undefined): ChatImageFamily {
  if (modelId === undefined) return "claude"
  if (/gpt-4o-mini/i.test(modelId)) return "gpt-4o-mini"
  if (/gpt-4\.1-mini/i.test(modelId)) return "gpt-4.1-mini"
  if (/gpt-/i.test(modelId)) return "openai"
  if (/gemini/i.test(modelId)) return "gemini"
  if (/deepseek/i.test(modelId)) return "deepseek"
  return "claude"
}
