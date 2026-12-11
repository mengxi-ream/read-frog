// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { FeatureProviderSelectorList } from "@/components/llm-providers/feature-provider-selector-list"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_SYNC_LOCKED_STORAGE_KEY } from "@/utils/config-sync/constants"
import { configSyncLockedAtom } from "@/utils/config-sync/locked"
import { DEFAULT_CONFIG } from "@/utils/constants/config"

// Keep the render shallow — we only care about which custom-action rows appear,
// not the provider dropdown internals.
vi.mock("@/components/llm-providers/provider-selector", () => ({
  default: () => <div>ProviderSelector</div>,
}))

type CustomAction = Config["selectionToolbar"]["customActions"][number]

function cloneConfig(config: Config): Config {
  return JSON.parse(JSON.stringify(config)) as Config
}

function makeAction(
  action: Pick<CustomAction, "id" | "name" | "providerId"> & Partial<CustomAction>,
): CustomAction {
  return {
    icon: "tabler:sparkles",
    systemPrompt: "You are helpful.",
    prompt: "Do something.",
    outputSchema: [],
    ...action,
  }
}

function renderWithConfig(config: Config, locked: string[] = []) {
  const store = createStore()
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  store.set(configAtom, config)
  store.set(configSyncLockedAtom, new Set(locked))
  render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <FeatureProviderSelectorList />
      </Provider>
    </QueryClientProvider>,
  )
}

describe("featureProviderSelectorList feature rows", () => {
  it("renders one provider row per feature key, including note suggestion", () => {
    renderWithConfig(cloneConfig(DEFAULT_CONFIG))

    // The test i18n facade resolves keys to themselves, so the row labels are
    // the raw feature label keys.
    for (const featureKey of [
      "pageTranslation",
      "videoSubtitles",
      "selectionTranslation",
      "inputTranslation",
      "noteSuggestion",
    ]) {
      expect(
        screen.getByText(`options.apiProviders.featureProviders.features.${featureKey}`),
      ).toBeInTheDocument()
    }
  })
})

describe("featureProviderSelectorList Chat row", () => {
  const chatLabel = "options.apiProviders.featureProviders.features.chat"

  it("has no Chat row while the side panel is switched off", () => {
    renderWithConfig(cloneConfig(DEFAULT_CONFIG))
    expect(screen.queryByText(chatLabel)).not.toBeInTheDocument()
  })

  it("has a Chat row once the side panel is switched on", () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    config.betaExperience.sidePanel = true
    renderWithConfig(config)
    expect(screen.getByText(chatLabel)).toBeInTheDocument()
  })
})

describe("featureProviderSelectorList custom action filtering", () => {
  afterEach(() => {
    fakeBrowser.reset()
  })

  it("only renders provider rows for enabled custom actions", () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    const providerId = config.providersConfig[0]!.id

    config.selectionToolbar.customActions = [
      makeAction({ id: "enabled-action", name: "Enabled Action", providerId, enabled: true }),
      makeAction({ id: "disabled-action", name: "Disabled Action", providerId, enabled: false }),
    ]

    renderWithConfig(config)

    expect(screen.getByText("Enabled Action")).toBeInTheDocument()
    expect(screen.queryByText("Disabled Action")).not.toBeInTheDocument()
  })

  // A newer build changed it: this build does not change it (`locked.ts`).
  it("leaves out an action that needs an update", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    const providerId = config.providersConfig[0]!.id
    config.selectionToolbar.customActions = [
      makeAction({ id: "open-action", name: "Open Action", providerId }),
      makeAction({ id: "locked-action", name: "Locked Action", providerId }),
    ]
    // What the locked list reads once mounted.
    await fakeBrowser.storage.local.set({
      [CONFIG_SYNC_LOCKED_STORAGE_KEY]: ["ai_action/locked-action"],
    })

    renderWithConfig(config, ["ai_action/locked-action"])

    expect(screen.getByText("Open Action")).toBeInTheDocument()
    expect(screen.queryByText("Locked Action")).not.toBeInTheDocument()
  })

  it("treats actions without an explicit enabled flag as enabled", () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    const providerId = config.providersConfig[0]!.id

    config.selectionToolbar.customActions = [
      makeAction({ id: "implicit-action", name: "Implicit Action", providerId }),
    ]

    renderWithConfig(config)

    expect(screen.getByText("Implicit Action")).toBeInTheDocument()
  })

  it("hides the custom actions section when every action is disabled", () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    const providerId = config.providersConfig[0]!.id

    config.selectionToolbar.customActions = [
      makeAction({ id: "disabled-action", name: "Disabled Action", providerId, enabled: false }),
    ]
    config.selectionToolbar.builtInActions.dictionary.enabled = false
    config.selectionToolbar.builtInActions.sentenceAnalysis.enabled = false
    config.selectionToolbar.builtInActions.improveWriting.enabled = false

    renderWithConfig(config)

    expect(screen.queryByText("Disabled Action")).not.toBeInTheDocument()
    expect(
      screen.queryByText("options.selectionToolbar.customActions.title"),
    ).not.toBeInTheDocument()
  })
})
