import type { HostedAiModel } from "@read-frog/providers"
import type { HostedAiReasoning } from "./types"
import type { BuiltInAiConfig } from "@/types/config/built-in-ai"
import { isHostedAiReasoning } from "@read-frog/providers"
import { getReplacedBuiltInAiModelId } from "./replaced-models"

/**
 * What a Built-in AI call is for, as far as its reasoning level goes: a feature
 * a model can be picked for (`pageTranslation`, `chat`…), an AI action, by its
 * id, or the Translation Hub's own use (`TRANSLATION_HUB_REASONING_USE`). Each
 * model keeps a level per use (`builtInAi.models[model].reasoning`), so a use
 * switched back to a model finds the level it had there.
 *
 * Language detection is no use of its own: the server always runs it at the
 * model's default, and it carries no level.
 */
export type HostedAiReasoningUse = string

/**
 * The Translation Hub's own use. It has no control, so the Hub always runs a
 * model at this use's default, the model's lowest level: it compares models,
 * and a level picked for page translation on a model would otherwise reach it
 * unseen, from a panel that shows the level only while page translation runs
 * there.
 */
export const TRANSLATION_HUB_REASONING_USE: HostedAiReasoningUse = "translationHub"

/** The level Chat starts at: enough to plan a step's tool calls. */
export const CHAT_DEFAULT_REASONING: HostedAiReasoning = "low"

/**
 * The level a use runs at on a model when `getHostedAiReasoningChoice` finds
 * none: Chat at `low`, every other use at the lowest level the model takes. A
 * model without `low` runs Chat at its lowest too. The model's levels come from
 * the server from the least reasoning to the most (`sanitizeHostedAiModels`).
 */
export function getDefaultHostedAiReasoning(
  model: HostedAiModel,
  use: HostedAiReasoningUse,
): HostedAiReasoning | null {
  const { levels } = model.reasoning
  if (use === "chat" && levels.includes(CHAT_DEFAULT_REASONING)) {
    return CHAT_DEFAULT_REASONING
  }
  return levels[0] ?? model.reasoning.default
}

/**
 * The level the use's control shows, and so what its requests ask for: the
 * level picked for it when the model takes it, otherwise the use's default.
 */
export function getHostedAiReasoningForUse(
  model: HostedAiModel,
  use: HostedAiReasoningUse,
  choice: string | undefined,
): HostedAiReasoning | null {
  return isHostedAiReasoning(choice) && model.reasoning.levels.includes(choice)
    ? choice
    : getDefaultHostedAiReasoning(model, use)
}

/**
 * The `reasoning` a request carries: the level the use's control shows, so the
 * request runs what the user sees, and a cache entry is filed under the level
 * that wrote it. Language detection (`use` "languageDetection") carries none.
 * When the list does not know the model, as before the first one arrives, the
 * pick goes as it is (the server runs a level a model does not take at its
 * default), and with no pick, nothing, but for Chat its default level.
 */
export function getRequestedHostedAiReasoningForUse(
  model: HostedAiModel | undefined,
  use: HostedAiReasoningUse,
  choice: string | undefined,
): HostedAiReasoning | undefined {
  if (use === "languageDetection") {
    return undefined
  }
  if (model) {
    return getHostedAiReasoningForUse(model, use, choice) ?? undefined
  }
  if (isHostedAiReasoning(choice)) {
    return choice
  }
  return use === "chat" ? CHAT_DEFAULT_REASONING : undefined
}

/**
 * The level picked for a use of a model, as the config holds it; undefined for
 * none. A model that took another's place goes by the level picked for that one
 * until it has its own: a migration cannot move levels to another model's id,
 * as every device that updates would send them to the cloud as its user's
 * change (SYNC.md).
 */
export function getHostedAiReasoningChoice(
  builtInAi: BuiltInAiConfig,
  modelId: string,
  use: HostedAiReasoningUse,
): string | undefined {
  const reasoning = Object.hasOwn(builtInAi.models, modelId)
    ? builtInAi.models[modelId]?.reasoning
    : undefined
  if (reasoning && Object.hasOwn(reasoning, use)) {
    return reasoning[use]
  }
  const replacedModelId = getReplacedBuiltInAiModelId(modelId)
  return replacedModelId === undefined
    ? undefined
    : getHostedAiReasoningChoice(builtInAi, replacedModelId, use)
}
