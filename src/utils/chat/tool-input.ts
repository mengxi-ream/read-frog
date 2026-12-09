function isJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/**
 * A tool call's input without the closing brackets written after its JSON has
 * ended, or null when that is not what is wrong with `text`.
 *
 * Claude Haiku 5.5 now and then ends a nested input with one `}` too many. The
 * call then fails before it runs, and the model has to make it again.
 */
export function dropSurplusClosers(text: string): string | null {
  let rest = text.trimEnd()
  while (rest.endsWith("}") || rest.endsWith("]")) {
    rest = rest.slice(0, -1).trimEnd()
    if (isJson(rest)) return rest
  }
  return null
}
