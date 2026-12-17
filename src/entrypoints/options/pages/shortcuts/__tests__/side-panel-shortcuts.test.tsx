// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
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

function sidePanelConfig({ on = true }: { on?: boolean } = {}) {
  const config = structuredClone(DEFAULT_CONFIG)
  config.sidePanel.enabled = on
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
  return store
}

function row(id: string) {
  return document.getElementById(id)!
}

function keyField(id: string) {
  return within(row(id)).getByPlaceholderText<HTMLInputElement>("shortcutKeySelector.placeholder")
}

function turnOnLink(id: string) {
  return within(row(id)).queryByRole("link", { name: /options\.shortcuts\.turnOn/ })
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

  it("records a new key into the settings", async () => {
    const store = await renderRows(sidePanelConfig())

    fireEvent.focus(keyField("side-panel-translate-shortcut"))
    fireEvent.keyDown(document, { key: "k", altKey: true, shiftKey: true, code: "KeyK" })

    await waitFor(() =>
      expect(store.get(configAtom).sidePanel.translateShortcut).toBe("Alt+Shift+K"),
    )
    expect(store.get(configAtom).sidePanel.shortcut).toBe("Alt+Shift+S")
  })

  it("flags a page shortcut on the same keys", async () => {
    const config = sidePanelConfig()
    config.pageTranslation.page.shortcut = "Alt+Shift+S"
    await renderRows(config)

    expect(
      within(row("side-panel-shortcut")).getByText(/^options\.shortcuts\.clash:/),
    ).toHaveTextContent("options.shortcuts.clash:options.shortcuts.pageTranslation.title")
  })

  it("offers the side panel's switch while simple mode has it off", async () => {
    await renderRows(sidePanelConfig({ on: false }))

    expect(screen.getByText("options.shortcuts.sidePanel.title")).toBeInTheDocument()
    for (const id of ["side-panel-shortcut", "side-panel-translate-shortcut"]) {
      expect(turnOnLink(id)?.getAttribute("href")).toMatch(
        /^\/advanced\/simple-mode\?section=simple-mode-sidePanel/,
      )
    }
  })

  it("offers to turn the Translation Hub on for the Translate key while simple mode has it off", async () => {
    const config = sidePanelConfig()
    config.translationHub.enabled = false
    await renderRows(config)

    expect(turnOnLink("side-panel-shortcut")).toBeNull()
    expect(turnOnLink("side-panel-translate-shortcut")?.getAttribute("href")).toMatch(
      /^\/advanced\/simple-mode\?section=simple-mode-translationHub/,
    )
  })

  it("has no rows on a phone, which has no side panel", async () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
    })
    await renderRows(sidePanelConfig())

    expect(screen.queryByText("options.shortcuts.sidePanel.title")).toBeNull()
  })
})
