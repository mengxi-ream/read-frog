import type { LanguageModelV4 } from "../hosted-model"
import type { Config } from "@/types/config/config"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { resolveChatModel } from "../model"

const state = vi.hoisted(() => ({
  config: undefined as unknown,
  plan: "free" as string | null,
  readPlan: undefined as unknown as import("vitest").Mock<() => Promise<string | null>>,
  /** What the user's own provider was sent, a call each. */
  sent: [] as { prompt: unknown }[],
  /** The server's list of Built-in AI's models, as the background last saw it. */
  hostedModels: [] as unknown[] | null,
}))

vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: vi.fn<() => Promise<unknown>>(async () => state.config),
}))

vi.mock("../plan", () => ({
  readChatPlan: (state.readPlan = vi.fn<() => Promise<string | null>>(async () => state.plan)),
}))

vi.mock("../../background-stream", () => ({
  resolveHostedModelRequest: vi.fn<() => Promise<unknown>>(async () => ({
    fields: { model: "gpt-6-luna", modelTier: "normal" },
    errorContext: { models: state.hostedModels },
  })),
}))

vi.mock("../hosted-model", () => ({
  createHostedChatModel: vi.fn<() => object>(() => ({})),
}))

// The user's own provider: it keeps what it is sent, and answers nothing.
vi.mock("@read-frog/providers/ai-sdk", () => ({
  getLanguageModelForConfig: (): LanguageModelV4 => ({
    specificationVersion: "v4",
    provider: "openai.chat",
    modelId: "test-model",
    supportedUrls: {},
    doGenerate() {
      throw new Error("Not used")
    },
    async doStream(options) {
      state.sent.push(options)
      return { stream: new ReadableStream({ start: (controller) => controller.close() }) }
    },
  }),
}))

function withChatProvider(providerId: string, patch?: (config: Config) => void): Config {
  const config = structuredClone(DEFAULT_CONFIG)
  config.chat.providerId = providerId
  patch?.(config)
  return config
}

beforeEach(() => {
  state.plan = "free"
  state.readPlan.mockClear()
  state.sent = []
  state.hostedModels = []
})

function withOwnProvider(): Config {
  return withChatProvider("openai-default", (config) => {
    const provider = config.providersConfig.find(({ id }) => id === "openai-default")!
    Object.assign(provider, { enabled: true, apiKey: "sk-test" })
  })
}

describe("resolveChatModel", () => {
  it("sizes a Built-in AI conversation for the account's plan", async () => {
    state.config = withChatProvider("read-frog-ai:gpt-6-luna")

    const free = await resolveChatModel({ conversationId: "c1" })
    expect(free.builtIn).toBe(true)
    expect(free.limits).toMatchObject({ tokens: 30_000, chars: 96_000 })

    state.plan = "ultra"
    const ultra = await resolveChatModel({ conversationId: "c1" })
    // Three times the tokens, and what the server takes of an Ultra step.
    expect(ultra.limits).toMatchObject({ tokens: 90_000, chars: 600_000 })
  })

  it("sends a Built-in AI model images when the server's list says it reads them", async () => {
    state.config = withChatProvider("read-frog-ai:gpt-6-luna")
    const luna = (inputs: string[]) => ({
      id: "gpt-6-luna",
      vendor: "openai",
      tier: "normal",
      modelRevision: "r1",
      reasoning: { levels: [], default: null },
      available: true,
      inputs,
    })

    state.hostedModels = [luna(["text", "image"])]
    const reads = await resolveChatModel({ conversationId: "c1" })
    expect(reads.imageInput).toBe(true)
    expect(reads.imageFamily).toBe("openai")

    state.hostedModels = [luna(["text"])]
    expect((await resolveChatModel({ conversationId: "c1" })).imageInput).toBe(false)
    // No list to go by: none.
    state.hostedModels = null
    expect((await resolveChatModel({ conversationId: "c1" })).imageInput).toBe(false)
  })

  it("sizes a conversation whose plan could not be read as the largest plan's", async () => {
    state.config = withChatProvider("read-frog-ai:gpt-6-luna")
    state.plan = null

    const unread = await resolveChatModel({ conversationId: "c1" })
    expect(unread.limits).toMatchObject({ tokens: 90_000, chars: 600_000 })
  })

  it("sizes one of the user's own models without asking for the plan", async () => {
    state.config = withOwnProvider()

    const own = await resolveChatModel({ conversationId: "c1" })
    expect(own.builtIn).toBe(false)
    expect(own.limits).toEqual({ tokens: 80_000, imageBytes: 4 * 1024 * 1024 })
    expect(state.readPlan).not.toHaveBeenCalled()
  })
})
