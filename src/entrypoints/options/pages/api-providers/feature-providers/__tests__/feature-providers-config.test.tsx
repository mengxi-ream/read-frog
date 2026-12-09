// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID } from "@/utils/constants/provider-ids"
import { FeatureProvidersConfig } from ".."

// The picker as a button that shows the provider it holds and picks another when clicked.
vi.mock("@/components/llm-providers/provider-selector", () => ({
  default: ({ value, onChange }: { value: string; onChange: (id: string) => void }) => (
    <button type="button" data-testid="picker" onClick={() => onChange("openai-default")}>
      {value}
    </button>
  ),
}))

const CHAT_LABEL = "options.apiProviders.featureProviders.features.chat"

async function renderSection(sidePanel: boolean) {
  const config = structuredClone<Config>(DEFAULT_CONFIG)
  config.betaExperience.sidePanel = sidePanel
  // A write reads the stored config and changes that, so the store alone is not enough.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <FeatureProvidersConfig />
      </Provider>
    </QueryClientProvider>,
  )
  return store
}

/** The picker of the row with this label: rows and pickers come in the same order. */
function pickerOf(label: string): HTMLElement {
  const row = screen
    .getAllByRole("heading", { level: 3 })
    .findIndex((heading) => within(heading).queryByText(label) !== null)
  const picker = screen.getAllByTestId("picker")[row]
  if (!picker) throw new Error(`No row is labelled ${label}`)
  return picker
}

describe("FeatureProvidersConfig", () => {
  afterEach(() => {
    fakeBrowser.reset()
  })

  it("has no Chat row while the side panel is switched off", async () => {
    await renderSection(false)
    expect(
      screen.getByText("options.apiProviders.featureProviders.features.noteSuggestion"),
    ).toBeInTheDocument()
    expect(screen.queryByText(CHAT_LABEL)).not.toBeInTheDocument()
  })

  it("has a Chat row with the side panel on, which sets the model Chat runs on", async () => {
    const store = await renderSection(true)
    expect(
      screen.getByText("options.apiProviders.featureProviders.descriptions.chat"),
    ).toBeInTheDocument()
    expect(pickerOf(CHAT_LABEL)).toHaveTextContent(DEFAULT_BUILT_IN_AI_PROVIDER_ID)

    await act(async () => {
      fireEvent.click(pickerOf(CHAT_LABEL))
    })

    expect(store.get(configAtom).chat.providerId).toBe("openai-default")
    expect(pickerOf(CHAT_LABEL)).toHaveTextContent("openai-default")
  })
})
