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

/**
 * What a tool reads its arguments from. The AI SDK holds a call's input to
 * none of the Chat tools' schemas, so it is whatever JSON the model wrote:
 * `null` from a model that writes that for no arguments, or a list, or a
 * string. Each is read as a call with no arguments. The server takes a
 * notebook tool's arguments only as an object and refuses the request for
 * any other, which the model is told of as a call that did not reach it.
 */
export function toToolArguments(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {}
}
