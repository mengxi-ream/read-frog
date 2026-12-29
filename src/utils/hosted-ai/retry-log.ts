import type { Logger } from "@/utils/logging/logger"
import type { RequestRetry } from "@/utils/request/request-queue"
import { getRequestErrorMeta } from "@/utils/request/retry-policy"

function readStringField(error: unknown, key: "name" | "code"): string | undefined {
  if (typeof error !== "object" || error === null) return undefined
  const value = (error as Record<string, unknown>)[key]
  return typeof value === "string" ? value : undefined
}

/**
 * Logs what made the queue send a Built-in AI request a second time, under the
 * id every send of it shares, for the first retry only. A server that already
 * answered the first send refuses the next with a 409 (REA-99); this tells what
 * came before such a refusal, by the logged kind and status: a connection lost
 * after the answer (kind "network", or a stream error), the server failing
 * after it (a 5xx), or the queue's own timeout (kind "timeout", after the
 * user's request timeout: 20 seconds by default, 5 at the least, plus more for
 * a large batch). Nothing from the request or the error's message, which may
 * quote the page: only the id, the error's status, kind, name and code, and the
 * times. Nothing for a request with no id: one sent to the user's own provider.
 */
export function logFirstBuiltInAiRetry(
  log: Logger,
  requestId: string | undefined,
): ((retry: RequestRetry) => void) | undefined {
  if (requestId === undefined) return undefined
  return ({ error, attempt, elapsedMs, delayMs }) => {
    if (attempt !== 1) return
    const { statusCode, kind } = getRequestErrorMeta(error)
    log.warn("Built-in AI request sent again", {
      requestId,
      statusCode,
      kind,
      errorName: readStringField(error, "name"),
      errorCode: readStringField(error, "code"),
      elapsedMs,
      delayMs,
    })
  }
}
