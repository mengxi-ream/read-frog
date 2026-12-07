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
 * request, and the API sets them for Built-in AI. A block that changes with
 * nearly every request gets none (see `UncachedInstructionBlock`).
 */
export type InstructionBlocks = readonly InstructionBlock[]

/** One block of a system prompt: a text that ends with a cache mark, or one that does not. */
export type InstructionBlock = string | UncachedInstructionBlock

/**
 * A block that changes with nearly every request, such as a custom prompt's
 * request rules (see `placeRequestBlocks`) or a system prompt the text to
 * translate went into (see `renderSystemPromptBlocks`). It is sent like any
 * other block, but never ends with a cache mark: Claude writes what a mark ends
 * at a quarter over the input price, and no later request would read this one
 * back.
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
 * A request's system prompt: one text, or blocks in cache order. A plain text
 * gets no cache mark, because its caller has not said which part stays the same.
 */
export type PromptInstructions = string | InstructionBlocks

/** The empty line the API joins blocks with for a model that takes one system text. */
export const INSTRUCTION_BLOCK_SEPARATOR = "\n\n"

/** The instructions as one text, joined as the API joins them. */
export function joinInstructions(instructions: PromptInstructions): string {
  return typeof instructions === "string"
    ? instructions
    : instructions.map(instructionBlockText).join(INSTRUCTION_BLOCK_SEPARATOR)
}

/** Prompt sections joined with an empty line, leaving out any that is empty. */
export function joinPromptSections(...sections: readonly (string | null | undefined)[]): string {
  return sections
    .filter((section): section is string => !!section && section.trim() !== "")
    .join(INSTRUCTION_BLOCK_SEPARATOR)
}
