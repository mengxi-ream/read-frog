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
