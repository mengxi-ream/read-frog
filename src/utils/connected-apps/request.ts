import type { ConnectedAppRequestDeps } from "./types"
import { CONNECTED_APP_REQUEST_TIMEOUT_MS, ConnectedAppRequestError } from "./types"

/**
 * One request to a connected app, given up after the timeout. Never with
 * cookies: neither app uses them, and a cookie of the browser's is none of
 * their business. A request that never got an answer is `unavailable`, with
 * `offline` as its reason unless it timed out.
 */
export async function requestConnectedApp(
  deps: ConnectedAppRequestDeps,
  url: string,
  init: RequestInit,
  offline: "not_running" | "http_error",
): Promise<Response> {
  const timeout = AbortSignal.timeout(deps.timeoutMs ?? CONNECTED_APP_REQUEST_TIMEOUT_MS)
  const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout
  try {
    return await deps.fetch(url, { ...init, credentials: "omit", signal })
  } catch (error) {
    const timedOut =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
    throw new ConnectedAppRequestError({
      kind: "unavailable",
      reason: timedOut ? "timeout" : offline,
      message: error instanceof Error ? error.message : undefined,
    })
  }
}

export async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
