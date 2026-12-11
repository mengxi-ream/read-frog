import type { LLMProviderConfig } from "@read-frog/providers"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { getRequestErrorMeta } from "@/utils/request/retry-policy"
import { aiTranslate } from "../ai"

const mocks = vi.hoisted(() => ({
  generateText: vi.fn<(...args: any[]) => any>(),
  getModelById: vi.fn<(...args: any[]) => any>(),
  resolveModelId: vi.fn<(...args: any[]) => any>(),
  getProviderOptionsWithOverride: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("ai", () => ({
  generateText: mocks.generateText,
}))

vi.mock("@/utils/providers/model", () => ({
  getModelById: mocks.getModelById,
}))

vi.mock("@read-frog/providers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@read-frog/providers")>()),
  resolveModelId: mocks.resolveModelId,
  getProviderOptionsWithOverride: mocks.getProviderOptionsWithOverride,
}))

const providerConfig: LLMProviderConfig = {
  id: "openai-default",
  name: "OpenAI",
  provider: "openai",
  enabled: true,
  apiKey: "sk-test",
  model: { model: "gpt-5.4-mini", isCustomModel: false, customModel: null },
}

const promptResolver = vi.fn<(...args: any[]) => any>().mockResolvedValue({
  systemPromptBlocks: ["rules", "page"],
  systemPrompt: "rules\n\npage",
  prompt: "prompt",
})

describe("aiTranslate", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getModelById.mockResolvedValue("model")
    mocks.resolveModelId.mockReturnValue("gpt-5.4-mini")
    mocks.getProviderOptionsWithOverride.mockReturnValue({})
  })

  it("sends the prompt's blocks joined to a model that caches by itself", async () => {
    mocks.generateText.mockResolvedValue({ text: "translated" })

    await aiTranslate("hello", "Chinese", providerConfig, promptResolver)

    expect(mocks.generateText).toHaveBeenCalledWith(
      expect.objectContaining({ instructions: "rules\n\npage", prompt: "prompt" }),
    )
  })

  it("ends each of the prompt's blocks with a cache breakpoint on Claude", async () => {
    mocks.getModelById.mockResolvedValue({ provider: "anthropic.messages", modelId: "claude" })
    mocks.generateText.mockResolvedValue({ text: "translated" })

    await aiTranslate("hello", "Chinese", providerConfig, promptResolver)

    const breakpoint = { anthropic: { cacheControl: { type: "ephemeral" } } }
    expect(mocks.generateText.mock.calls[0]![0].instructions).toEqual([
      { role: "system", content: "rules", providerOptions: breakpoint },
      { role: "system", content: "\n\npage", providerOptions: breakpoint },
    ])
  })

  it("preserves AI SDK error metadata for retry policy decisions", async () => {
    const rateLimitedError = Object.assign(new Error("Too Many Requests"), {
      statusCode: 429,
      isRetryable: true,
      responseHeaders: {
        "retry-after": "2",
      },
    })
    mocks.generateText.mockRejectedValue(rateLimitedError)

    const error = await aiTranslate("hello", "Chinese", providerConfig, promptResolver).catch(
      (caughtError) => caughtError,
    )

    expect(error).toBe(rateLimitedError)
    expect(getRequestErrorMeta(error)).toEqual(
      expect.objectContaining({
        statusCode: 429,
        isRetryable: true,
        retryAfterMs: 2000,
        kind: "rate-limit",
      }),
    )
  })

  it("preserves response body as the display message when the AI SDK message is generic", async () => {
    const responseBody = '{"code":404,"message":"模型 Kimi-K2-Instruct-09051 无效","data":{}}'
    const invalidModelError = Object.assign(new Error("Something went wrong"), {
      statusCode: 404,
      isRetryable: false,
      responseBody,
    })
    mocks.generateText.mockRejectedValue(invalidModelError)

    const error = await aiTranslate("hello", "Chinese", providerConfig, promptResolver).catch(
      (caughtError) => caughtError,
    )

    expect(error).toBe(invalidModelError)
    expect(error.message).toBe(responseBody)
    expect(getRequestErrorMeta(error)).toEqual(
      expect.objectContaining({
        statusCode: 404,
        isRetryable: false,
        kind: "bad-request",
      }),
    )
  })
})
