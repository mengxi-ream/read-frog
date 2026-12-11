import { describe, expect, it } from "vitest"
import { createLogger } from "@/utils/logging/logger"
import { captureLogs, logRecord } from "@/utils/logging/testing"
import { RequestQueueTimeoutError } from "@/utils/request/request-queue"
import { logFirstBuiltInAiRetry } from "../retry-log"

const REQUEST_ID = "123e4567-e89b-42d3-a456-426614174005"

describe("logFirstBuiltInAiRetry", () => {
  it("logs what the first send failed with, with nothing from the request or the message", () => {
    const logs = captureLogs()
    const onRetry = logFirstBuiltInAiRetry(createLogger("test"), REQUEST_ID)!
    const serverError = Object.assign(new Error("Translate: <the page's text>"), {
      code: "INTERNAL_SERVER_ERROR",
      status: 500,
    })

    onRetry({ error: serverError, attempt: 1, elapsedMs: 1_234, delayMs: 1_000 })

    expect(logs).toEqual([
      logRecord("warn", "Built-in AI request sent again", {
        requestId: REQUEST_ID,
        statusCode: 500,
        kind: "unknown",
        errorName: "Error",
        errorCode: "INTERNAL_SERVER_ERROR",
        elapsedMs: 1_234,
        delayMs: 1_000,
      }),
    ])
    expect(JSON.stringify(logs)).not.toContain("the page's text")
  })

  it("tells the queue's own timeout from a lost connection", () => {
    const logs = captureLogs()
    const onRetry = logFirstBuiltInAiRetry(createLogger("test"), REQUEST_ID)!

    onRetry({
      error: new RequestQueueTimeoutError("Task 1 timed out after 20000ms"),
      attempt: 1,
      elapsedMs: 20_000,
      delayMs: 1_000,
    })
    onRetry({
      error: new TypeError("network error"),
      attempt: 1,
      elapsedMs: 1_500,
      delayMs: 1_000,
    })

    expect(logs.map(({ fields }) => [fields.kind, fields.errorName, fields.elapsedMs])).toEqual([
      ["timeout", "Error", 20_000],
      ["network", "TypeError", 1_500],
    ])
  })

  it("logs the first retry only", () => {
    const logs = captureLogs()
    const onRetry = logFirstBuiltInAiRetry(createLogger("test"), REQUEST_ID)!

    onRetry({ error: new Error("network error"), attempt: 2, elapsedMs: 10, delayMs: 2_000 })

    expect(logs).toEqual([])
  })

  it("is nothing for a request with no id, one sent to the user's own provider", () => {
    expect(logFirstBuiltInAiRetry(createLogger("test"), undefined)).toBeUndefined()
  })
})
