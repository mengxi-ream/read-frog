import type { LLMProviderConfig } from "@read-frog/providers"
import { DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { getLanguageModelForConfig } from "@read-frog/providers/ai-sdk"
import { generateText } from "ai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { joinInstructions } from "@/utils/prompts/instructions"
import { toModelInstructions } from "../prompt-cache"

const BREAKPOINT = { anthropic: { cacheControl: { type: "ephemeral" } } }

/** A fetch that answers like `kind` and records the request body it was sent. */
function fakeFetch(kind: "anthropic" | "openai") {
  const answer =
    kind === "anthropic"
      ? {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [{ type: "text", text: "ok" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 1, output_tokens: 1 },
        }
      : {
          id: "chat_1",
          object: "chat.completion",
          created: 0,
          model: "deepseek-flash",
          choices: [
            { index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }
  return vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(answer), { headers: { "content-type": "application/json" } }),
  )
}

function sentBody(fetch: ReturnType<typeof fakeFetch>) {
  return JSON.parse(fetch.mock.calls[0]![1]!.body as string)
}

/**
 * A model as the extension makes it, from `@read-frog/providers`, so the tests
 * also see the provider name `toModelInstructions` reads. `fetch`, when given,
 * answers its requests: the AI SDK reads the global fetch when it sends one.
 */
function modelFor(provider: "anthropic" | "deepseek" | "openai", fetch?: typeof globalThis.fetch) {
  if (fetch) vi.stubGlobal("fetch", fetch)
  const config = { ...DEFAULT_PROVIDER_CONFIG[provider], apiKey: "test" } as LLMProviderConfig
  return getLanguageModelForConfig(config, { websiteUrl: "https://example.com" })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("toModelInstructions", () => {
  const claude = modelFor("anthropic")
  const gpt = modelFor("openai")

  it("ends each block with a cache breakpoint on an Anthropic model", () => {
    expect(toModelInstructions(["Rules", "Page"], claude)).toEqual([
      { role: "system", content: "Rules", providerOptions: BREAKPOINT },
      { role: "system", content: "\n\nPage", providerOptions: BREAKPOINT },
    ])
  })

  it("starts every block after the first with the empty line the others are joined with", () => {
    const blocks = ["Rules", "Page", { text: "Terms", cache: false as const }]
    const sent = toModelInstructions(blocks, claude) as { content: string }[]

    expect(sent.map((message) => message.content).join("")).toBe(joinInstructions(blocks))
    expect(sent[0]!.content).toBe("Rules")
  })

  it("sends a block that changes with every request with no breakpoint", () => {
    expect(toModelInstructions(["Rules", { text: "Terms", cache: false }], claude)).toEqual([
      { role: "system", content: "Rules", providerOptions: BREAKPOINT },
      { role: "system", content: "\n\nTerms" },
    ])
  })

  it("joins the blocks into one text for a model that caches by itself", () => {
    expect(toModelInstructions(["Rules", "Page"], gpt)).toBe("Rules\n\nPage")
    expect(toModelInstructions(["Rules", "Page"], "gateway/model")).toBe("Rules\n\nPage")
    expect(toModelInstructions(["Rules", { text: "Terms", cache: false }], gpt)).toBe(
      "Rules\n\nTerms",
    )
  })

  it("sends a plain string as it is, with no breakpoint", () => {
    expect(toModelInstructions("Rules", claude)).toBe("Rules")
    expect(toModelInstructions(undefined, claude)).toBeUndefined()
  })

  it("leaves out an empty block, which Claude would refuse", () => {
    expect(toModelInstructions(["Rules", ""], claude)).toEqual([
      { role: "system", content: "Rules", providerOptions: BREAKPOINT },
    ])
    expect(toModelInstructions(["", "Page"], claude)).toEqual([
      { role: "system", content: "Page", providerOptions: BREAKPOINT },
    ])
  })

  it("reaches Anthropic as system blocks that each carry cache_control", async () => {
    const fetch = fakeFetch("anthropic")
    const model = modelFor("anthropic", fetch)

    await generateText({
      model,
      instructions: toModelInstructions(["Rules", "Page"], model),
      prompt: "Hello",
    })

    const system = sentBody(fetch).system as { text: string }[]
    expect(system).toEqual([
      { type: "text", text: "Rules", cache_control: { type: "ephemeral" } },
      { type: "text", text: "\n\nPage", cache_control: { type: "ephemeral" } },
    ])
    // Claude reads its system blocks back to back: what it reads is the joined text.
    expect(system.map((block) => block.text).join("")).toBe("Rules\n\nPage")
  })

  it("reaches Anthropic with no cache_control on a block that changes with every request", async () => {
    const fetch = fakeFetch("anthropic")
    const model = modelFor("anthropic", fetch)

    await generateText({
      model,
      instructions: toModelInstructions(["Rules", { text: "Terms", cache: false }], model),
      prompt: "Hello",
    })

    expect(sentBody(fetch).system).toEqual([
      { type: "text", text: "Rules", cache_control: { type: "ephemeral" } },
      { type: "text", text: "\n\nTerms" },
    ])
  })

  it("reaches DeepSeek as the one system message it always got", async () => {
    const fetch = fakeFetch("openai")
    const model = modelFor("deepseek", fetch)

    await generateText({
      model,
      instructions: toModelInstructions(["Rules", "Page"], model),
      prompt: "Hello",
    })

    expect(sentBody(fetch).messages).toEqual([
      { role: "system", content: "Rules\n\nPage" },
      { role: "user", content: "Hello" },
    ])
  })
})
