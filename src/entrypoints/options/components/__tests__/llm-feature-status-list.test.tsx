// @vitest-environment jsdom

import type { Config } from "@/types/config/config"
import { render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { MemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { DEFAULT_PROVIDER_CONFIG } from "@/utils/constants/providers"
import { LlmFeatureStatusList } from "../llm-feature-status-list"

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await vi.importActual<typeof import("jotai")>("jotai")
  return {
    configAtom: atom<Config | null>(null),
    configFieldsAtomMap: { providersConfig: atom<Config["providersConfig"]>([]) },
  }
})

vi.mock("@/components/llm-providers/use-hosted-ai-status", () => ({
  useHostedAiStatus: () => ({
    status: undefined,
    isSignedIn: false,
    isPending: false,
    isError: false,
  }),
}))

const provider = { ...structuredClone(DEFAULT_PROVIDER_CONFIG.openai), id: "my-openai" }

function renderList(enabled: boolean) {
  const providers = [{ ...provider, enabled }]
  const config = structuredClone(DEFAULT_CONFIG)
  config.providersConfig = providers
  config.pageTranslation.providerId = provider.id
  const store = createStore()
  store.set(configAtom, config)
  void store.set(configFieldsAtomMap.providersConfig, providers)
  render(
    <Provider store={store}>
      <MemoryRouter>
        <LlmFeatureStatusList featureKeys={["pageTranslation"]} />
      </MemoryRouter>
    </Provider>,
  )
}

describe("LlmFeatureStatusList", () => {
  it("shows a feature on a provider that is on as set up", () => {
    renderList(true)

    expect(
      screen.getByText("options.apiProviders.aiContentAware.llmProviderConfigured"),
    ).toBeInTheDocument()
  })

  // Another device may have turned it off: cloud sync carries that.
  it("shows a feature on a provider that is turned off as not set up", () => {
    renderList(false)

    expect(
      screen.getByText("options.apiProviders.aiContentAware.llmProviderNotConfigured"),
    ).toBeInTheDocument()
  })
})
