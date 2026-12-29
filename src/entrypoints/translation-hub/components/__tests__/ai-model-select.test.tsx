// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { selectedProviderIdsAtom } from "../../atoms"
import { AiModelSelect } from "../translation-service-dropdown"

vi.mock("@/components/llm-providers/use-built-in-ai-models", () => ({
  useBuiltInAiModels: () => ({ models: [] }),
}))

vi.mock("@/components/llm-providers/use-hosted-ai-provider-options", () => ({
  useHostedAiProviderOptions: (_capability: string, providers: unknown[]) => providers,
}))

vi.mock("@/components/providers/theme-provider", () => ({
  useTheme: () => ({ theme: "light" }),
}))

function providerName(id: string) {
  return DEFAULT_CONFIG.providersConfig.find((config) => config.id === id)!.name
}

async function renderSelect(selectedProviderIds: string[]) {
  const config = structuredClone(DEFAULT_CONFIG)
  config.translationHub.selectedProviderIds = selectedProviderIds
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  render(
    <Provider store={store}>
      <AiModelSelect />
    </Provider>,
  )
  return store
}

function toggle(id: string) {
  const option = screen.getByRole("option", { name: providerName(id) })
  fireEvent.pointerDown(option, { pointerType: "mouse" })
  fireEvent.click(option)
}

describe("AiModelSelect", () => {
  afterEach(() => {
    cleanup()
    fakeBrowser.reset()
  })

  it("offers only the models, and edits them in the list the hub translates with", async () => {
    const store = await renderSelect([
      "google-translate-default",
      "deepseek-default",
      "microsoft-translate-default",
    ])
    fireEvent.click(screen.getByRole("combobox"))

    expect(
      screen.queryByRole("option", { name: providerName("google-translate-default") }),
    ).not.toBeInTheDocument()

    toggle("openai-default")
    expect(store.get(selectedProviderIdsAtom)).toEqual([
      "google-translate-default",
      "deepseek-default",
      "microsoft-translate-default",
      "openai-default",
    ])

    toggle("deepseek-default")
    expect(store.get(selectedProviderIdsAtom)).toEqual([
      "google-translate-default",
      "microsoft-translate-default",
      "openai-default",
    ])
  })
})
