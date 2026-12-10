import { describe, expect, it } from "vitest"
import { ChatContextOverflowError, getContextRecovery } from "../recovery"

describe("getContextRecovery", () => {
  it("compacts for a step Built-in AI would not take", () => {
    expect(getContextRecovery(new ChatContextOverflowError("too long"))).toBe("shrink")
  })

  it.each([
    "This model's maximum context length is 128000 tokens. However, your messages resulted in 130532 tokens.",
    "Your input exceeds the context window of this model. Please adjust your input and try again.",
    "prompt is too long: 213462 tokens > 200000 maximum",
    "The input token count (1196265) exceeds the maximum number of tokens allowed (1048575).",
    "This model's maximum prompt length is 131072 but the request contains 537812 tokens.",
    "Please reduce the length of the messages or completion.",
    "Input is too long for requested model.",
    "too many tokens: total number of tokens in the prompt cannot exceed 4081",
    "Invalid request: Your request exceeded model token limit: 8192",
    "the request exceeds the available context size",
  ])("compacts when a provider says the conversation is too long: %s", (message) => {
    expect(getContextRecovery(new Error(message))).toBe("shrink")
  })

  it.each([
    "messages.5.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.",
    "`thinking` or `redacted_thinking` blocks in the latest assistant message cannot be modified.",
    "Item 'rs_abc' of type 'reasoning' was provided without its required following item.",
    "Item with id 'rs_0123456789abcdef' not found. Items are not persisted when `store` is set to false.",
    "Function call is missing a thought_signature in functionCall parts.",
  ])("strips what the provider attached when it refuses it: %s", (message) => {
    expect(getContextRecovery(new Error(message))).toBe("strip")
  })

  it("reads a provider's response body, and the error under a retry error", () => {
    const apiError = Object.assign(new Error("Bad Request"), {
      responseBody: '{"error":{"message":"prompt is too long: 250000 tokens > 200000 maximum"}}',
    })
    expect(getContextRecovery(apiError)).toBe("shrink")
    expect(
      getContextRecovery(
        Object.assign(new Error("Failed after 3 attempts."), { lastError: apiError }),
      ),
    ).toBe("shrink")
  })

  it.each([
    "Incorrect API key provided",
    "Rate limit reached for requests",
    "Failed to fetch",
    "The model `foo` does not exist",
  ])("leaves every other failure alone: %s", (message) => {
    expect(getContextRecovery(new Error(message))).toBeNull()
  })

  // Cutting a conversation does nothing for an account that is sending too
  // much, and the turns it drops are gone for good.
  it.each([
    "Too many tokens, please wait before trying again.",
    "Too many tokens per day, please wait before trying again.",
    "Rate limit reached: token limit of 60000 per minute exceeded",
  ])("does not compact for a provider that is throttling: %s", (message) => {
    expect(getContextRecovery(new Error(message))).toBeNull()
  })

  it("does not compact for a 429, whatever it says", () => {
    const throttled = Object.assign(new Error("Too many tokens"), {
      name: "AI_APICallError",
      statusCode: 429,
    })
    expect(getContextRecovery(throttled)).toBeNull()
    expect(
      getContextRecovery(
        Object.assign(new Error("Failed after 3 attempts."), { lastError: throttled }),
      ),
    ).toBeNull()
    // The same words from a request that was refused for its size.
    expect(
      getContextRecovery(Object.assign(new Error("Too many tokens"), { statusCode: 400 })),
    ).toBe("shrink")
  })

  it("leaves a failure that is not an error alone", () => {
    expect(getContextRecovery(undefined)).toBeNull()
    expect(getContextRecovery("prompt is too long")).toBeNull()
  })
})
