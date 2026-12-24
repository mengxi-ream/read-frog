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

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * `template` with its tokens replaced in one pass, and how many of the
 * characters put in are context and content.
 *
 * One pass over the template only: a value goes in as it is and is never read
 * for tokens. The values are a page's text, its title, a selection, and a
 * paragraph about prompt variables holds `{{webTitle}}` as text. A chain of
 * `replaceAll` calls, which this was, put the paragraph in and then replaced the
 * page's title and text into it (Featurebase #4434). A replacer function also
 * keeps `$$`, `$&` and the like in a value as they are, which a replacement
 * string reads as patterns. When two replacements name one token, the first
 * one's value goes in.
 */
export function replacePromptTokens(
  template: string,
  replacements: readonly PromptTokenReplacement[],
): PromptPartChars & { text: string } {
  const byToken = new Map<string, PromptTokenReplacement>()
  for (const replacement of replacements) {
    if (replacement.token !== "" && !byToken.has(replacement.token)) {
      byToken.set(replacement.token, replacement)
    }
  }
  if (byToken.size === 0) return { text: template, contextChars: 0, contentChars: 0 }

  // Longest first, so a token that begins another cannot match inside it.
  const pattern = new RegExp(
    [...byToken.keys()]
      .toSorted((a, b) => b.length - a.length)
      .map(escapeRegExp)
      .join("|"),
    "g",
  )
  let contextChars = 0
  let contentChars = 0
  const text = template.replace(pattern, (token) => {
    const { value, part } = byToken.get(token)!
    if (part === "context") contextChars += value.length
    else if (part === "content") contentChars += value.length
    return value
  })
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
