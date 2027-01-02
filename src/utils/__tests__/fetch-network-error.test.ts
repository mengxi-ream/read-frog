import { APICallError } from "ai"
import { describe, expect, it } from "vitest"
import { isConnectionLostMidway } from "../fetch-network-error"

const wrapped = (cause: Error) =>
  new APICallError({
    message: "Failed to process successful response",
    url: "https://api.example.com/v1/chat/completions",
    requestBodyValues: {},
    statusCode: 200,
    cause,
  })

describe("isConnectionLostMidway", () => {
  // Firefox 162 and Edge 159 on Android, a while after another app came to the front.
  it("tells an answer whose connection went from one its provider refused", () => {
    expect(isConnectionLostMidway(wrapped(new TypeError("Error in input stream")))).toBe(true)
    expect(isConnectionLostMidway(new TypeError("network error"))).toBe(true)

    expect(isConnectionLostMidway(wrapped(new Error("Invalid JSON")))).toBe(false)
    expect(isConnectionLostMidway(new TypeError("Failed to fetch"))).toBe(false)
    expect(isConnectionLostMidway(new Error("network error"))).toBe(false)
  })
})
