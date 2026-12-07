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
 * request, and the API sets them for Built-in AI.
 */
export type InstructionBlocks = readonly string[]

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
    : instructions.join(INSTRUCTION_BLOCK_SEPARATOR)
}

/** Prompt sections joined with an empty line, leaving out any that is empty. */
export function joinPromptSections(...sections: readonly (string | null | undefined)[]): string {
  return sections
    .filter((section): section is string => !!section && section.trim() !== "")
    .join(INSTRUCTION_BLOCK_SEPARATOR)
}
