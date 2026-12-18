// @vitest-environment jsdom
import type { HostedAiModel, ProviderConfig } from "@read-frog/providers"
import type { ProviderSelectorOption } from "@/utils/providers/provider-display"
import { sanitizeHostedAiModels } from "@read-frog/providers"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  HAIKU_PROVIDER_ID,
  LUNA_PROVIDER_ID,
  SOL_PROVIDER_ID,
  testHostedAiModels,
} from "@/utils/hosted-ai/__tests__/test-models"
import { getBuiltInAiSelectorItems } from "@/utils/providers/provider-registry"
import { ChatModelMenu } from "../chat-model-menu"

const OWN_OPENAI: ProviderConfig = {
  id: "openai-default",
  name: "OpenAI",
  enabled: true,
  provider: "openai",
  model: { model: "gpt-5.4-mini", isCustomModel: false, customModel: null },
}

interface TestBuiltInAi {
  models: Record<string, { reasoning?: Record<string, string> }>
}

const state = vi.hoisted(() => {
  /** The config's Built-in AI settings, as the menu reads and writes them. */
  const builtInAi: TestBuiltInAi = { models: {} }
  return {
    providerId: "",
    models: [] as HostedAiModel[],
    setProviderId: (_id: string) => {},
    builtInAi,
  }
})

vi.mock("@/components/llm-providers/use-feature-providers", () => ({
  useFeatureProvider: () => {
    const providers: ProviderSelectorOption[] = [
      ...getBuiltInAiSelectorItems(state.models),
      OWN_OPENAI,
    ]
    return { providers, providerId: state.providerId, setProviderId: state.setProviderId }
  },
}))

vi.mock("@/components/llm-providers/use-built-in-ai-models", () => ({
  useBuiltInAiModels: () => ({ models: state.models, isLive: true }),
}))

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  const writes = atom(0)
  const configAtom = atom((get) => {
    get(writes)
    return { builtInAi: state.builtInAi }
  })
  // Merges a level the way the real write does, so the slider reads it back.
  const writeConfigAtom = atom(null, (_get, set, update: { builtInAi: TestBuiltInAi }) => {
    const models = { ...state.builtInAi.models }
    for (const [id, settings] of Object.entries(update.builtInAi.models)) {
      models[id] = { reasoning: { ...models[id]?.reasoning, ...settings.reasoning } }
    }
    state.builtInAi = { models }
    set(writes, (count) => count + 1)
    return Promise.resolve()
  })
  return { configAtom, writeConfigAtom }
})

vi.mock("@/components/providers/theme-provider", () => ({
  useTheme: () => ({ theme: "light" }),
}))

vi.mock("@/utils/content-script/background-asset-url", () => ({
  resolveContentScriptAssetBlob: vi.fn<(url: string) => Promise<Blob | null>>(),
  shouldProxyAssetUrl: () => false,
}))

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, values?: Array<string | number>) =>
      values ? `${key}:${values.join("|")}` : key,
  },
  formatUiAlternatives: (items: readonly string[]) => items.join(" or "),
}))

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const LEVEL = (level: string) => `options.apiProviders.builtInModel.reasoningLevels.${level}`
const REASONING_LABEL = (model: string) => `sidePanel.chat.reasoning:${model}`

function renderMenu(providerId: string, reasoning: Record<string, Record<string, string>> = {}) {
  state.providerId = providerId
  state.builtInAi = {
    models: Object.fromEntries(
      Object.entries(reasoning).map(([id, levels]) => [id, { reasoning: levels }]),
    ),
  }
  render(
    <Provider store={createStore()}>
      <ChatModelMenu />
    </Provider>,
  )
}

async function openMenu() {
  const trigger = screen.getByRole("button", { expanded: false })
  await act(async () => {
    fireEvent.click(trigger)
  })
  return screen.findByRole("menu")
}

describe("ChatModelMenu", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", NoopResizeObserver)
    state.models = sanitizeHostedAiModels(testHostedAiModels()) ?? []
    state.setProviderId = vi.fn<(id: string) => void>()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("picks a model from the menu", async () => {
    renderMenu(LUNA_PROVIDER_ID)
    await openMenu()
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitemradio", { name: /^Claude Haiku 5\.5/ }))
    })
    expect(state.setProviderId).toHaveBeenCalledWith(HAIKU_PROVIDER_ID)
  })

  it("opens from the keyboard on the checked model, as the select did", async () => {
    renderMenu(LUNA_PROVIDER_ID)
    const trigger = screen.getByRole("button", { expanded: false })
    act(() => trigger.focus())
    await act(async () => {
      fireEvent.keyDown(trigger, { key: "ArrowDown" })
    })
    const luna = await screen.findByRole("menuitemradio", { name: /^GPT-6 Luna/ })
    await waitFor(() => expect(document.activeElement).toBe(luna))
    // It stays there, highlighted, and the arrow keys go on from it.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(document.activeElement).toBe(luna)
    expect(luna.hasAttribute("data-highlighted")).toBe(true)
    await act(async () => {
      fireEvent.keyDown(luna, { key: "ArrowDown" })
    })
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("menuitemradio", { name: /^DeepSeek V4\.1 Flash/ }),
      ),
    )
  })

  it("focuses the list of models, not the slider, when a click opens the menu", async () => {
    // Without the list, a click would focus the first control it can, the
    // slider, where the arrow keys change the level instead of moving through
    // the models. These are a mouse's events: fireEvent.click alone sends
    // detail 0, which Base UI takes for a screen reader's click and opens on a
    // row, as a keyboard open does.
    renderMenu(LUNA_PROVIDER_ID)
    const trigger = screen.getByRole("button", { expanded: false })
    fireEvent.pointerDown(trigger, { pointerType: "mouse", button: 0 })
    fireEvent.mouseDown(trigger, { button: 0, detail: 1 })
    fireEvent.pointerUp(trigger, { pointerType: "mouse", button: 0 })
    fireEvent.mouseUp(trigger, { button: 0, detail: 1 })
    fireEvent.click(trigger, { button: 0, detail: 1 })
    const menu = await screen.findByRole("menu")
    await waitFor(() => expect(document.activeElement).toBe(menu))
    // It stays there: a click is not redirected to the checked model.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(document.activeElement).toBe(menu)
    expect(menu.contains(screen.getByRole("slider"))).toBe(false)
  })

  it("shows a Built-in model's Chat level on a slider, named for the model", async () => {
    renderMenu(LUNA_PROVIDER_ID)
    await openMenu()
    const slider = screen.getByRole("slider", { name: REASONING_LABEL("GPT-6 Luna") })
    // Chat starts at Low; GPT-6 Luna takes five levels, from Off.
    expect(slider.getAttribute("aria-valuetext")).toBe(LEVEL("low"))
    expect((slider as HTMLInputElement).max).toBe("4")
  })

  it("writes the level a key moves to for Chat on that model alone", async () => {
    renderMenu(LUNA_PROVIDER_ID, { "gpt-6-luna": { pageTranslation: "none" } })
    await openMenu()
    const slider = screen.getByRole("slider", { name: REASONING_LABEL("GPT-6 Luna") })
    await act(async () => {
      fireEvent.keyDown(slider, { key: "ArrowRight" })
    })
    expect(state.builtInAi).toEqual({
      models: { "gpt-6-luna": { reasoning: { pageTranslation: "none", chat: "medium" } } },
    })
    expect(slider.getAttribute("aria-valuetext")).toBe(LEVEL("medium"))
    // The closed button's bars follow.
    expect(screen.getByRole("button", { expanded: true }).textContent).toContain(
      REASONING_LABEL(LEVEL("medium")),
    )
  })

  it("shows the level picked before, and only the levels the model takes", async () => {
    renderMenu(SOL_PROVIDER_ID, { "gpt-6.2-sol": { chat: "high" } })
    await openMenu()
    const slider = screen.getByRole("slider", { name: REASONING_LABEL("GPT-6.2 Sol") })
    expect(slider.getAttribute("aria-valuetext")).toBe(LEVEL("high"))
    // Low, Medium, High, Extra high.
    expect((slider as HTMLInputElement).max).toBe("3")
  })

  it("shows the level on the closed button as bars, in place of the chevron", () => {
    renderMenu(LUNA_PROVIDER_ID, { "gpt-6-luna": { chat: "high" } })
    const button = screen.getByRole("button", { expanded: false })
    expect(button.textContent).toContain(REASONING_LABEL(LEVEL("high")))
    const bars = button.querySelector("[data-slot=reasoning-bars]")
    // GPT-6 Luna: Low, Medium, High, Extra high above Off; High fills three.
    expect(bars?.children).toHaveLength(4)
    expect(bars?.querySelectorAll("[data-filled]")).toHaveLength(3)
    expect(button.querySelector(".tabler-icon-chevron-down")).toBeNull()
  })

  it("keeps the chevron, and no level, on the button for the user's own provider", () => {
    renderMenu(OWN_OPENAI.id)
    const button = screen.getByRole("button", { expanded: false })
    expect(button.querySelector("[data-slot=reasoning-bars]")).toBeNull()
    expect(button.querySelector(".tabler-icon-chevron-down")).not.toBeNull()
  })

  it("offers no level for the user's own provider", async () => {
    renderMenu(OWN_OPENAI.id)
    await openMenu()
    expect(screen.queryByRole("slider")).toBeNull()
  })

  it("offers no level for a model that takes one", async () => {
    state.models =
      sanitizeHostedAiModels(
        testHostedAiModels({ "gpt-6-luna": { reasoning: { levels: ["low"], default: "low" } } }),
      ) ?? []
    renderMenu(LUNA_PROVIDER_ID)
    await openMenu()
    expect(screen.queryByRole("slider")).toBeNull()
  })

  it("asks to choose again when the stored model is not one of the options", async () => {
    renderMenu("read-frog-ai:retired-model")
    expect(screen.getByRole("button", { expanded: false }).textContent).toContain(
      "configReference.reselect",
    )
  })
})
