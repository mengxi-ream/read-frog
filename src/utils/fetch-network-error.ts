// The browsers' fetch network failures (Chrome, Firefox, Safari). Matched by
// name and message rather than `instanceof`: an error relayed from the
// background arrives as a plain Error that keeps only its name, and other
// TypeErrors that merely mention fetch (a malformed base URL, a non-Latin-1
// header value) are broken setups, not outages.
const NETWORK_ERROR_MESSAGE =
  /^(?:Failed to fetch|NetworkError when attempting to fetch resource|Load failed)/

export function isFetchNetworkError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false
  const { name, message } = error as { name?: unknown; message?: unknown }
  return name === "TypeError" && typeof message === "string" && NETWORK_ERROR_MESSAGE.test(message)
}

const LOST_MIDWAY_MESSAGE =
  /^(?:network error|Error in input stream|The network connection was lost|Load failed)/

const MAX_CAUSE_DEPTH = 5

/**
 * Whether a response broke off because its connection was gone, as a phone's is once its browser
 * has been in the background for some seconds. The AI SDK wraps it as a call that failed.
 */
export function isConnectionLostMidway(error: unknown): boolean {
  let current = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
    if (typeof current !== "object" || current === null) return false
    const { name, message, cause } = current as Record<string, unknown>
    if (name === "TypeError" && typeof message === "string" && LOST_MIDWAY_MESSAGE.test(message)) {
      return true
    }
    current = cause
  }
  return false
}
