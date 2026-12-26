import type { Config } from "@/types/config/config"
import type { QwenMtProviderConfig } from "@/utils/providers/promptable-provider"
import { DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getRequestErrorMeta } from "@/utils/request/retry-policy"
import { executeTranslate } from "../../execute-translate"

// Only fetch is replaced: these tests are about the request that leaves the extension.
const fetchMock = vi.fn<typeof fetch>()

const promptResolver = vi.fn<(...args: any[]) => any>()

const langConfig: Config["language"] = {
  sourceCode: "auto",
  targetCode: "zh-Hans",
  level: "intermediate",
}

const alibaba: QwenMtProviderConfig = {
  ...DEFAULT_PROVIDER_CONFIG.alibaba,
  provider: "alibaba",
  apiKey: "sk-test",
  model: { model: "qwen3.8-flash", isCustomModel: true, customModel: "qwen-mt-flash" },
}

function jsonResponse(body: unknown, init?: { status: number; headers: Record<string, string> }) {
  return new Response(JSON.stringify(body), init)
}

function answer(content: string) {
  return jsonResponse({
    id: "chatcmpl-1",
    model: "qwen-mt-flash",
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  })
}

function sentRequest() {
  const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit & { body: string }]
  return { url, headers: new Headers(init.headers), body: JSON.parse(init.body) }
}

describe("translating with Qwen-MT", () => {
  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockImplementation(async () => answer("translated"))
    vi.stubGlobal("fetch", fetchMock)
    promptResolver.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("sends one user message with the bare text, and the languages in translation_options", async () => {
    const result = await executeTranslate("Hello, world", langConfig, alibaba, promptResolver)

    expect(result).toBe("translated")
    expect(promptResolver).not.toHaveBeenCalled()
    const { url, headers, body } = sentRequest()
    expect(url).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions")
    expect(headers.get("authorization")).toBe("Bearer sk-test")
    expect(body).toEqual({
      model: "qwen-mt-flash",
      messages: [{ role: "user", content: "Hello, world" }],
      translation_options: { source_lang: "auto", target_lang: "zh" },
    })
  })

  it("works through a custom OpenAI-compatible provider", async () => {
    await executeTranslate(
      "Hello",
      langConfig,
      {
        ...DEFAULT_PROVIDER_CONFIG["openai-compatible"],
        provider: "openai-compatible",
        apiKey: "sk-test",
        baseURL: "https://workspace.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
        temperature: 0.2,
        model: { model: "use-custom-model", isCustomModel: true, customModel: "qwen-mt-plus" },
      },
      promptResolver,
    )

    const { url, body } = sentRequest()
    expect(url).toBe(
      "https://workspace.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/chat/completions",
    )
    expect(body).toMatchObject({ model: "qwen-mt-plus", temperature: 0.2 })
    expect(body.messages).toHaveLength(1)
  })

  it("falls back to the endpoint the other Alibaba models use without a base URL", async () => {
    await executeTranslate("Hello", langConfig, { ...alibaba, baseURL: undefined }, promptResolver)

    expect(sentRequest().url).toBe(
      "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
    )
  })

  it.each([
    ["zh-Hant", "zh_tw"],
    ["pt-BR", "pt"],
    ["fil", "tl"],
    ["yue", "yue"],
    ["ja", "ja"],
  ] as const)("names %s as Qwen-MT does: %s", async (targetCode, expected) => {
    await executeTranslate("Hello", { ...langConfig, targetCode }, alibaba, promptResolver)

    expect(sentRequest().body.translation_options.target_lang).toBe(expected)
  })

  it("leaves a rate limit to the request queue, with the API's own message", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse(
        { error: { message: "Requests rate limit exceeded", code: "limit_requests" } },
        { status: 429, headers: { "retry-after": "2" } },
      ),
    )

    const error = await executeTranslate("Hello", langConfig, alibaba, promptResolver).catch(
      (reason: unknown) => reason,
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(error).toMatchObject({ message: "Requests rate limit exceeded" })
    expect(getRequestErrorMeta(error)).toMatchObject({
      statusCode: 429,
      kind: "rate-limit",
      retryAfterMs: 2000,
    })
  })
})
