import type { Instructions, LanguageModel, SystemModelMessage } from "ai"
import type { PromptInstructions } from "@/utils/prompts/instructions"
import { instructionBlockText, joinInstructions } from "@/utils/prompts/instructions"

/**
 * Claude caches a prompt only up to a cache breakpoint the request sets. Five
 * minutes, the default: a page's batches come seconds apart, and every hit
 * starts the five minutes again.
 */
const ANTHROPIC_CACHE_BREAKPOINT = {
  anthropic: { cacheControl: { type: "ephemeral" } },
} satisfies SystemModelMessage["providerOptions"]

/** The AI SDK's Anthropic provider, direct or behind an Anthropic-compatible base URL. */
function isAnthropicModel(model: LanguageModel): boolean {
  return typeof model !== "string" && model.provider.split(".")[0] === "anthropic"
}

/**
 * A BYOK request's instructions as the AI SDK takes them for `model`.
 *
 * On a model from the AI SDK's Anthropic provider each block becomes a system
 * message that ends with a cache breakpoint, so the request reads back what an
 * earlier one with the same start cached (a translate prompt uses at most two of
 * the four allowed). A start shorter than the model's minimum (512 tokens on
 * Claude Haiku 5.5) is not cached and costs nothing extra; a longer one that is
 * not cached yet is written at a quarter over the input price. So a block that
 * changes with nearly every request (an `UncachedInstructionBlock`) becomes a
 * system message with no breakpoint, which costs what it did before caching.
 *
 * Every other provider gets the blocks joined into the one system text it always
 * got. OpenAI and DeepSeek cache that by themselves. Claude reached through
 * another provider, such as Amazon Bedrock, OpenRouter or IF API, caches only at
 * a mark of that provider's own kind, which is not set here, so those requests
 * are not cached. A plain string is sent as it is, with no breakpoint.
 */
export function toModelInstructions(
  instructions: PromptInstructions | undefined,
  model: LanguageModel,
): Instructions | undefined {
  if (instructions === undefined || typeof instructions === "string") return instructions
  if (!isAnthropicModel(model)) return joinInstructions(instructions)
  return instructions.flatMap((block) => {
    const content = instructionBlockText(block)
    if (content === "") return []
    return typeof block === "string"
      ? [{ role: "system" as const, content, providerOptions: ANTHROPIC_CACHE_BREAKPOINT }]
      : [{ role: "system" as const, content }]
  })
}
