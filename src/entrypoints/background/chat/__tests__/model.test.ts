import type { Config } from "@/types/config/config"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { resolveChatModel } from "../model"

const state = vi.hoisted(() => ({
  config: undefined as unknown,
  plan: "free" as string | null,
  readPlan: undefined as unknown as import("vitest").Mock<() => Promise<string | null>>,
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
    errorContext: { models: [] },
  })),
}))

vi.mock("../hosted-model", () => ({
  createHostedChatModel: vi.fn<() => object>(() => ({})),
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
})

describe("resolveChatModel", () => {
  it("sizes a Built-in AI conversation for the account's plan", async () => {
    state.config = withChatProvider("read-frog-ai:gpt-6-luna")

    const free = await resolveChatModel({ conversationId: "c1" })
    expect(free.builtIn).toBe(true)
    expect(free.limits).toMatchObject({ tokens: 30_000, chars: 96_000 })

    state.plan = "ultra"
    const ultra = await resolveChatModel({ conversationId: "c1" })
    // Three times the tokens; a step still carries what the server takes of any plan.
    expect(ultra.limits).toEqual({ ...free.limits, tokens: 90_000 })
  })

  it("sizes a conversation whose plan could not be read as the largest plan's", async () => {
    state.config = withChatProvider("read-frog-ai:gpt-6-luna")
    state.plan = null

    const unread = await resolveChatModel({ conversationId: "c1" })
    expect(unread.limits).toMatchObject({ tokens: 90_000, chars: 96_000 })
  })

  it("sizes one of the user's own models without asking for the plan", async () => {
    state.config = withChatProvider("openai-default", (config) => {
      const provider = config.providersConfig.find(({ id }) => id === "openai-default")!
      Object.assign(provider, { enabled: true, apiKey: "sk-test" })
    })

    const own = await resolveChatModel({ conversationId: "c1" })
    expect(own.builtIn).toBe(false)
    expect(own.limits).toEqual({ tokens: 80_000 })
    expect(state.readPlan).not.toHaveBeenCalled()
  })
})
