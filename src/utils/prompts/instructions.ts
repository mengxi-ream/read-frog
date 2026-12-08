import type { HostedAiInstructions } from "@read-frog/api-contract"
import {
  HOSTED_AI_INSTRUCTION_PART_SEPARATOR,
  HOSTED_AI_INSTRUCTION_PARTS_MAX,
  joinHostedAiInstructions,
} from "@read-frog/api-contract"

/**
 * A system prompt split where its text starts to change more often, so that a
 * model's prompt cache can reuse its start.
 *
 * Prompt caching bills the start of a request at a tenth of the price
 * (DeepSeek: about a fiftieth) when it matches, character for character, the
 * start of a recent request. Only the start counts: from the first character
 * that differs, nothing after it matches. So a prompt puts what never changes
 * first and what changes most last. A built-in translate prompt's first block
 * is the same for every request into one language, its second for every request
 * from one page, and what changes from request to request goes in the user
 * message.
 *
 * OpenAI and DeepSeek cache on their own, so they get the blocks joined into one
 * text. Claude caches only up to a point the request marks, so on Claude each
 * block ends with such a mark: `toModelInstructions` sets them for a BYOK
 * request, and the API sets them for Built-in AI's page translation and video
 * subtitles, which get the blocks as the parts of their `instructions` (see
 * `toHostedAiInstructions`). A block that changes with nearly every request gets
 * none on a BYOK request (see `UncachedInstructionBlock`).
 */
export type InstructionBlocks = readonly InstructionBlock[]

/** One block of a system prompt: a text that ends with a cache mark, or one that does not. */
export type InstructionBlock = string | UncachedInstructionBlock

/**
 * A block that changes with nearly every request, such as a custom prompt's
 * request rules (see `placeRequestBlocks`) or a system prompt the text to
 * translate went into (see `renderSystemPromptBlocks`). It is sent like any
 * other block, but on a BYOK request never ends with a cache mark: Claude writes
 * what a mark ends at a quarter over the input price, and no later request would
 * read this one back. On page translation and video subtitles Built-in AI marks
 * the end of every part it gets, so there such a block and every block after it
 * go as one last part (see `toHostedAiInstructions`).
 */
export interface UncachedInstructionBlock {
  readonly text: string
  readonly cache: false
}

/** A block's text, whether or not it ends with a cache mark. */
export function instructionBlockText(block: InstructionBlock): string {
  return typeof block === "string" ? block : block.text
}

/**
 * A request's system prompt: one text, or blocks in cache order. On a BYOK
 * request a plain text gets no cache mark, because its caller has not said
 * which part stays the same.
 */
export type PromptInstructions = string | InstructionBlocks

/** The empty line blocks are joined with, as the API joins instruction parts. */
export const INSTRUCTION_BLOCK_SEPARATOR = HOSTED_AI_INSTRUCTION_PART_SEPARATOR

/** The instructions as one text, joined as the API joins instruction parts: what every model reads. */
export function joinInstructions(instructions: PromptInstructions): string {
  return typeof instructions === "string"
    ? instructions
    : joinHostedAiInstructions(instructions.map(instructionBlockText))
}

/**
 * The instructions as Built-in AI takes them: a text as it is, and blocks as its
 * instruction parts. On page translation and video subtitles (their
 * segmentation included) the API ends each part with a Claude cache breakpoint,
 * so a page's first batch reads the rules that every other request into its
 * language cached; every other feature and model gets the parts joined. There
 * the API marks every part, so the parts stop at the first block with no cache
 * mark: that block and every block after it go as one last part, the only one
 * written to the cache without a later read. Blocks past the most parts the API
 * takes join the last one too.
 */
export function toHostedAiInstructions(
  instructions: PromptInstructions | undefined,
): HostedAiInstructions | undefined {
  if (instructions === undefined || typeof instructions === "string") return instructions
  const uncached = instructions.findIndex((block) => typeof block !== "string")
  const keep = Math.min(
    uncached === -1 ? instructions.length : uncached,
    HOSTED_AI_INSTRUCTION_PARTS_MAX - 1,
  )
  const parts = instructions.slice(0, keep).map(instructionBlockText)
  const rest = instructions.slice(keep)
  return rest.length === 0 ? parts : [...parts, joinInstructions(rest)]
}

/** Prompt sections joined with an empty line, leaving out any that is empty. */
export function joinPromptSections(...sections: readonly (string | null | undefined)[]): string {
  return sections
    .filter((section): section is string => !!section && section.trim() !== "")
    .join(INSTRUCTION_BLOCK_SEPARATOR)
}
