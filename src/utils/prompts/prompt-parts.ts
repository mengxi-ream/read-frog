/**
 * How many of a prompt's characters are context and how many are content, as a
 * Built-in AI request's diagnostics count them (`HostedAiRequestDiagnosticsSchema`
 * in `@read-frog/api-contract`). Everything else in the prompt is instruction.
 */
export interface PromptPartChars {
  /** What the call is given to go by: a page's or video's title, text or summary, the paragraphs around a selection. */
  contextChars: number
  /** The text the call works on: paragraphs, subtitle cues, a selection, an input box's text. */
  contentChars: number
}

export interface PromptTokenReplacement {
  token: string
  value: string
  /** Left out for a value that instructs, such as the target language. */
  part?: "context" | "content"
}

/**
 * `template` with each token replaced in turn, as a chain of `replaceAll` calls
 * replaces them, and how many of the characters put in are context and content.
 */
export function replacePromptTokens(
  template: string,
  replacements: readonly PromptTokenReplacement[],
): PromptPartChars & { text: string } {
  let text = template
  let contextChars = 0
  let contentChars = 0
  for (const { token, value, part } of replacements) {
    const replaced = text.replaceAll(token, value)
    if (part) {
      // Measured rather than taken from `value`: `replaceAll` reads `$$`, `$&`
      // and the like in a replacement string, so page text holding them goes in
      // changed.
      const inserted = replaced.length - text.length + (text.split(token).length - 1) * token.length
      if (part === "context") contextChars += inserted
      else contentChars += inserted
    }
    text = replaced
  }
  return { text, contextChars, contentChars }
}

export function sumPromptPartChars(parts: readonly PromptPartChars[]): PromptPartChars {
  let contextChars = 0
  let contentChars = 0
  for (const part of parts) {
    contextChars += part.contextChars
    contentChars += part.contentChars
  }
  return { contextChars, contentChars }
}
