import { describe, expect, it } from "vitest"
import {
  attachRequestErrorMeta,
  defaultRequestRetryPolicy,
  getRequestErrorMeta,
  getRequestErrorMetaChain,
  isOutputLengthLimitError,
  isPermanentRequestError,
  isRateLimitRequestError,
  MAX_CONSECUTIVE_RATE_LIMIT_PAUSES,
  MAX_RATE_LIMIT_RETRIES_PER_TASK,
  MAX_RETRY_AFTER_MS,
  RATE_LIMIT_BASE_PAUSE_MS,
} from "../retry-policy"

const retryContext = {
  retryCount: 0,
  maxRetries: 2,
  baseRetryDelayMs: 100,
  now: 0,
  rateLimitRetryCount: 0,
  consecutiveRateLimits: 0,
}

function errorWithStatus(statusCode: number) {
  return Object.assign(new Error(`HTTP ${statusCode}`), { statusCode })
}

function rateLimitError(headers?: Record<string, string>) {
  return Object.assign(new Error("Too Many Requests"), {
    statusCode: 429,
    ...(headers ? { responseHeaders: headers } : {}),
  })
}

describe("request retry policy", () => {
  it.each([
    { statusCode: 408, kind: "timeout" },
    { statusCode: 409, kind: "unknown" },
  ] as const)(
    "keeps $statusCode retryable instead of classifying it as bad-request",
    ({ statusCode, kind }) => {
      const error = errorWithStatus(statusCode)

      expect(getRequestErrorMeta(error)).toEqual(
        expect.objectContaining({
          statusCode,
          kind,
        }),
      )
      expect(defaultRequestRetryPolicy.decide(error, retryContext)).toEqual(
        expect.objectContaining({
          action: "retry",
        }),
      )
    },
  )

  it("fails ordinary bad requests without retrying", () => {
    expect(getRequestErrorMeta(errorWithStatus(400))).toEqual(
      expect.objectContaining({
        statusCode: 400,
        kind: "bad-request",
      }),
    )
    expect(defaultRequestRetryPolicy.decide(errorWithStatus(400), retryContext)).toEqual({
      action: "fail",
    })
  })

  it.each([401, 403, 404])("keeps %s as queue-fatal", (statusCode) => {
    expect(defaultRequestRetryPolicy.decide(errorWithStatus(statusCode), retryContext)).toEqual({
      action: "fail",
      failQueue: true,
    })
  })

  it("drains the queue on access-denied metadata without classifying it as a rate limit", () => {
    const error = attachRequestErrorMeta(new Error("upgrade required"), {
      kind: "access-denied",
      isRetryable: false,
    })

    expect(defaultRequestRetryPolicy.decide(error, retryContext)).toEqual({
      action: "fail",
      failQueue: true,
    })
    expect(isRateLimitRequestError(error)).toBe(false)
  })

  describe("output cut short at the length limit", () => {
    // How the background stream tags the error, explicit flag included.
    const tagged = () =>
      attachRequestErrorMeta(new Error("The AI output reached the length limit."), {
        kind: "output-length-limit",
        isRetryable: false,
      })
    // With neither the symbol nor the flag: the kind alone still stops retries.
    const kindOnly = () =>
      Object.assign(new Error("The AI output reached the length limit."), {
        kind: "output-length-limit",
      })

    it.each([
      { name: "tagged", error: tagged },
      { name: "kind only", error: kindOnly },
    ])("never sends the same request again ($name)", ({ error }) => {
      expect(isOutputLengthLimitError(error())).toBe(true)
      expect(defaultRequestRetryPolicy.decide(error(), retryContext)).toEqual({ action: "fail" })
    })

    it("leaves other untagged errors retryable as before", () => {
      const error = new Error("The AI output reached the length limit.")
      expect(isOutputLengthLimitError(error)).toBe(false)
      expect(defaultRequestRetryPolicy.decide(error, retryContext)).toEqual(
        expect.objectContaining({ action: "retry" }),
      )
    })
  })

  describe("OpenAI insufficient_quota", () => {
    // What the AI SDK's APICallError carries for an empty OpenAI balance.
    function openAiError(code: string, message: string) {
      return Object.assign(new Error(message), {
        statusCode: 429,
        responseBody: JSON.stringify({ error: { message, type: code, param: null, code } }),
      })
    }

    it("drains the queue at once instead of pausing as a rate limit", () => {
      const error = openAiError("insufficient_quota", "You exceeded your current quota.")

      expect(getRequestErrorMeta(error)).toEqual({ kind: "access-denied", isRetryable: false })
      expect(isRateLimitRequestError(error)).toBe(false)
      expect(defaultRequestRetryPolicy.decide(error, retryContext)).toEqual({
        action: "fail",
        failQueue: true,
      })
    })

    it("stays a denial after the provider call attaches its metadata", () => {
      const error = openAiError("insufficient_quota", "You exceeded your current quota.")
      attachRequestErrorMeta(error, getRequestErrorMeta(error))

      expect(defaultRequestRetryPolicy.decide(error, retryContext)).toEqual({
        action: "fail",
        failQueue: true,
      })
    })

    it("still pauses on an ordinary OpenAI rate limit", () => {
      const error = openAiError("rate_limit_exceeded", "Rate limit reached for gpt-4o.")

      expect(defaultRequestRetryPolicy.decide(error, retryContext).action).toBe("pause-and-retry")
    })
  })

  describe("isPermanentRequestError", () => {
    /** How the content script sees an error the background relayed: the cause of its own. */
    function relayed(cause: object) {
      return new Error("Translation failed", { cause: Object.assign(new Error("x"), cause) })
    }

    it("finds an error every later request repeats down the cause chain", () => {
      expect(
        isPermanentRequestError(
          relayed({
            statusCode: 429,
            responseBody: JSON.stringify({ error: { code: "insufficient_quota" } }),
          }),
        ),
      ).toBe(true)
      // A hosted denial keeps its kind as a plain field: messaging drops the symbol.
      expect(isPermanentRequestError(relayed({ kind: "access-denied" }))).toBe(true)
      // A wrong key, an empty balance, no permission, a wrong model or endpoint.
      for (const statusCode of [401, 402, 403, 404]) {
        expect(isPermanentRequestError(relayed({ statusCode }))).toBe(true)
      }
    })

    it("leaves out errors a later request may get past", () => {
      for (const statusCode of [400, 408, 429, 500, 503]) {
        expect(isPermanentRequestError(relayed({ statusCode }))).toBe(false)
      }
      expect(isPermanentRequestError(new Error("timed out"))).toBe(false)
      expect(isPermanentRequestError("access-denied")).toBe(false)
    })
  })

  describe("getRequestErrorMetaChain", () => {
    it("reads the meta of each error down the cause chain, the error itself first", () => {
      const error = new Error("Translation failed", {
        cause: Object.assign(new Error("Unauthorized"), { statusCode: 401 }),
      })

      expect(getRequestErrorMetaChain(error).map(({ statusCode }) => statusCode)).toEqual([
        undefined,
        401,
      ])
      expect(getRequestErrorMetaChain("not an error")).toEqual([])
    })

    it("gives OpenAI's empty balance no status, so nothing reads it as a rate limit", () => {
      const quota = Object.assign(new Error("You exceeded your current quota"), {
        statusCode: 429,
        responseBody: JSON.stringify({ error: { code: "insufficient_quota" } }),
      })

      expect(getRequestErrorMetaChain(quota)).toEqual([
        { kind: "access-denied", isRetryable: false },
      ])
    })
  })

  it("preserves explicit bad-request metadata precedence", () => {
    const error = attachRequestErrorMeta(errorWithStatus(409), { kind: "bad-request" })

    expect(getRequestErrorMeta(error)).toEqual(
      expect.objectContaining({
        statusCode: 409,
        kind: "bad-request",
      }),
    )
    expect(defaultRequestRetryPolicy.decide(error, retryContext)).toEqual({
      action: "fail",
    })
  })

  describe("429 pause-and-retry", () => {
    it("pauses instead of failing the queue", () => {
      const decision = defaultRequestRetryPolicy.decide(rateLimitError(), retryContext)
      expect(decision.action).toBe("pause-and-retry")
      if (decision.action !== "pause-and-retry") return
      // no Retry-After header: exponential base pause with ≤10% jitter
      expect(decision.pauseMs).toBeGreaterThanOrEqual(RATE_LIMIT_BASE_PAUSE_MS)
      expect(decision.pauseMs).toBeLessThanOrEqual(RATE_LIMIT_BASE_PAUSE_MS * 1.1)
    })

    it("honors a Retry-After seconds header larger than the backoff", () => {
      const decision = defaultRequestRetryPolicy.decide(
        rateLimitError({ "retry-after": "30" }),
        retryContext,
      )
      expect(decision).toEqual({ action: "pause-and-retry", pauseMs: 30_000 })
    })

    it("prefers a retry-after-ms header over retry-after", () => {
      const decision = defaultRequestRetryPolicy.decide(
        rateLimitError({ "retry-after-ms": "15000", "retry-after": "1" }),
        retryContext,
      )
      expect(decision).toEqual({ action: "pause-and-retry", pauseMs: 15_000 })
    })

    it("honors explicit retryAfterMs metadata", () => {
      const error = attachRequestErrorMeta(rateLimitError(), { retryAfterMs: 42_000 })
      const decision = defaultRequestRetryPolicy.decide(error, retryContext)
      expect(decision).toEqual({ action: "pause-and-retry", pauseMs: 42_000 })
    })

    it("clamps a hostile Retry-After to MAX_RETRY_AFTER_MS", () => {
      const decision = defaultRequestRetryPolicy.decide(
        rateLimitError({ "retry-after": "86400" }),
        retryContext,
      )
      expect(decision).toEqual({ action: "pause-and-retry", pauseMs: MAX_RETRY_AFTER_MS })
    })

    it("doubles the base pause per consecutive rate-limit window", () => {
      const decision = defaultRequestRetryPolicy.decide(rateLimitError(), {
        ...retryContext,
        consecutiveRateLimits: 2,
      })
      expect(decision.action).toBe("pause-and-retry")
      if (decision.action !== "pause-and-retry") return
      expect(decision.pauseMs).toBeGreaterThanOrEqual(RATE_LIMIT_BASE_PAUSE_MS * 4)
      expect(decision.pauseMs).toBeLessThanOrEqual(RATE_LIMIT_BASE_PAUSE_MS * 4 * 1.1)
    })

    it("fails the queue once consecutive pauses hit the cap", () => {
      expect(
        defaultRequestRetryPolicy.decide(rateLimitError(), {
          ...retryContext,
          consecutiveRateLimits: MAX_CONSECUTIVE_RATE_LIMIT_PAUSES,
        }),
      ).toEqual({ action: "fail", failQueue: true })
    })

    it("fails the queue once a single task exhausts its 429 retry budget", () => {
      expect(
        defaultRequestRetryPolicy.decide(rateLimitError(), {
          ...retryContext,
          rateLimitRetryCount: MAX_RATE_LIMIT_RETRIES_PER_TASK,
        }),
      ).toEqual({ action: "fail", failQueue: true })
    })

    it("classifies rate limits by kind as well as status code", () => {
      const error = attachRequestErrorMeta(new Error("slow down"), { kind: "rate-limit" })
      const decision = defaultRequestRetryPolicy.decide(error, retryContext)
      expect(decision.action).toBe("pause-and-retry")
    })
  })

  // REA-99: a Built-in AI request id the server has seen before.
  describe("a request id the server has seen before", () => {
    function inFlightError(retryAfterMs: number) {
      return attachRequestErrorMeta(errorWithStatus(409), {
        statusCode: 409,
        isRetryable: true,
        kind: "in-flight",
        retryAfterMs,
      })
    }

    it("fails at once when marked not retryable, where a 409 alone still retries", () => {
      const refused = attachRequestErrorMeta(errorWithStatus(409), { isRetryable: false })

      expect(defaultRequestRetryPolicy.decide(refused, retryContext)).toEqual({ action: "fail" })
      expect(defaultRequestRetryPolicy.decide(errorWithStatus(409), retryContext).action).toBe(
        "retry",
      )
    })

    it("retries a request still in flight after the wait the server names, not the backoff", () => {
      // The backoff would be 100 ms (baseRetryDelayMs) for the first retry.
      const decision = defaultRequestRetryPolicy.decide(inFlightError(7_000), retryContext)

      expect(decision.action).toBe("retry")
      if (decision.action !== "retry") return
      expect(decision.delayMs).toBeGreaterThanOrEqual(7_000)
      expect(decision.delayMs).toBeLessThanOrEqual(7_700)
    })

    it("caps the wait for a request still in flight", () => {
      const decision = defaultRequestRetryPolicy.decide(inFlightError(60 * 60_000), retryContext)

      expect(decision).toEqual({ action: "retry", delayMs: MAX_RETRY_AFTER_MS })
    })

    it("spends the ordinary retry budget on a request still in flight", () => {
      expect(
        defaultRequestRetryPolicy.decide(inFlightError(1_000), {
          ...retryContext,
          retryCount: retryContext.maxRetries,
        }),
      ).toEqual({ action: "fail" })
    })

    it("reads the in-flight kind from a relayed error's own fields", () => {
      const relayed = Object.assign(new Error("Hosted AI request ID has already been used."), {
        statusCode: 409,
        kind: "in-flight",
        retryAfterMs: 2_000,
      })

      expect(getRequestErrorMeta(relayed)).toEqual(
        expect.objectContaining({ statusCode: 409, kind: "in-flight", retryAfterMs: 2_000 }),
      )
    })
  })
})
