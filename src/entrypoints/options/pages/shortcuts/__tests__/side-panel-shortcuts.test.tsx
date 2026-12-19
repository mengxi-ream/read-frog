// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { cleanup, render, screen, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { MemoryRouter } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { formatShortcut } from "@/utils/shortcut"
import { SidePanelShortcutRows } from "../side-panel-shortcuts"

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, substitutions?: string[]) =>
      substitutions ? `${key}:${substitutions.join("|")}` : key,
  },
}))

vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: vi.fn<(toast: unknown) => void>() },
}))

vi.mock("../../difficult-words/access", () => ({
  useIsDifficultWordsOpen: () => true,
}))

afterEach(() => {
  cleanup()
  fakeBrowser.reset()
  vi.unstubAllGlobals()
})

function sidePanelConfig() {
  const config = structuredClone(DEFAULT_CONFIG)
  config.sidePanel.enabled = true
  return config
}

async function renderRows(config: Config) {
  // The config atom reloads from storage once mounted.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  render(
    <MemoryRouter>
      <Provider store={store}>
        <SidePanelShortcutRows />
      </Provider>
    </MemoryRouter>,
  )
}

function row(id: string) {
  return document.getElementById(id)!
}

function keyField(id: string) {
  return within(row(id)).getByPlaceholderText<HTMLInputElement>("shortcutKeySelector.placeholder")
}

describe("the side panel's shortcuts", () => {
  it("shows each key from the settings, the default where the settings have none", async () => {
    const config = sidePanelConfig()
    config.sidePanel.translateShortcut = "Alt+Shift+K"
    delete config.sidePanel.shortcut
    await renderRows(config)

    expect(keyField("side-panel-shortcut").value).toBe(formatShortcut("Alt+Shift+S"))
    expect(keyField("side-panel-translate-shortcut").value).toBe(formatShortcut("Alt+Shift+K"))
  })

  it("flags a page shortcut on the same keys", async () => {
    const config = sidePanelConfig()
    config.pageTranslation.page.shortcut = "Alt+Shift+S"
    await renderRows(config)

    expect(
      within(row("side-panel-shortcut")).getByText(/^options\.shortcuts\.clash:/),
    ).toHaveTextContent("options.shortcuts.clash:options.shortcuts.pageTranslation.title")
  })

  it("has no rows on a phone, which has no side panel", async () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
    })
    await renderRows(sidePanelConfig())

    expect(screen.queryByText("options.shortcuts.sidePanel.title")).toBeNull()
  })
})
