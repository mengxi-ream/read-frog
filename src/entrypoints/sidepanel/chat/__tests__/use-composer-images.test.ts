// @vitest-environment jsdom

import type { ReactNode } from "react"
import { HOSTED_AI_CHAT_STEP_LIMITS } from "@read-frog/api-contract"
import { renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { createElement } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { useChatImageInput } from "../use-composer-images"

const state = vi.hoisted(() => ({
  /** The server's status, as the panel's query has it. */
  status: undefined as unknown,
  /** Whether each status query was turned on. */
  statusEnabled: [] as (boolean | undefined)[],
  plan: undefined as string | null | undefined,
}))

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  return { configAtom: atom<unknown>(undefined) }
})

vi.mock("@/components/llm-providers/use-hosted-ai-status", () => ({
  useHostedAiStatus: (options: { enabled?: boolean } = {}) => {
    state.statusEnabled.push(options.enabled)
    return { status: state.status, isSignedIn: true, isPending: false, isError: false }
  },
}))

vi.mock("@/components/user-account-menu/shared", () => ({
  useResolvedAccountPlan: () => state.plan,
}))

/** The hook, with Chat on the provider of this id. */
function renderInput(providerId = "read-frog-ai:gpt-6-luna") {
  const config = structuredClone(DEFAULT_CONFIG)
  config.chat = { ...config.chat, providerId }
  const store = createStore()
  store.set(configAtom, config)
  return renderHook(() => useChatImageInput(), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(Provider, { store }, children),
  }).result.current
}

/** GPT-6 Luna as the server lists it, reading `inputs`. */
const luna = (inputs: string[]) => ({
  models: [{ id: "gpt-6-luna", vendor: "openai", tier: "normal", modelRevision: "r1", inputs }],
})

beforeEach(() => {
  state.status = luna(["text", "image"])
  state.statusEnabled = []
  state.plan = "free"
})

describe("useChatImageInput", () => {
  it("takes images on a Built-in AI model the server says reads them, as much as its plan's step carries", () => {
    expect(renderInput()).toEqual({
      allowance: {
        bytes: HOSTED_AI_CHAT_STEP_LIMITS.free.imageBytes,
        tokens: 15_000,
        family: "openai",
      },
      settingsProviderId: null,
    })
    expect(state.statusEnabled).toContain(true)
  })

  it("takes none on a Built-in AI model that reads none, or before the server's list comes", () => {
    state.status = luna(["text"])
    expect(renderInput().allowance).toBeNull()
    state.status = undefined
    expect(renderInput().allowance).toBeNull()
  })

  it("sizes them as a turn does: the largest plan while it is not known, Free for a plan of no size here", () => {
    state.plan = undefined
    expect(renderInput().allowance?.tokens).toBe(45_000)
    state.plan = null
    expect(renderInput().allowance?.tokens).toBe(45_000)
    state.plan = "team"
    expect(renderInput().allowance?.tokens).toBe(15_000)
  })

  it("asks no status of the server on the user's own provider, whose settings can say it reads images", () => {
    expect(renderInput("openai-default").settingsProviderId).toBe("openai-default")
    expect(state.statusEnabled.every((enabled) => enabled === false)).toBe(true)
  })
})
