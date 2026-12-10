// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { SIDE_PANEL_COMMANDS } from "@/utils/constants/side-panel-commands"
import { formatHotkeyParts } from "@/utils/os"
import { readSidePanelShortcuts } from "@/utils/side-panel-shortcuts"
import { SidePanelShortcutRows, SidePanelShortcutsContext } from "../side-panel-shortcuts"

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, substitutions?: string[]) =>
      substitutions ? `${key}:${substitutions.join("|")}` : key,
  },
}))

vi.mock("../../difficult-words/access", () => ({
  useIsDifficultWordsOpen: () => true,
}))

afterEach(() => {
  cleanup()
  fakeBrowser.reset()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function sidePanelConfig({ beta = true }: { beta?: boolean } = {}) {
  const config = structuredClone(DEFAULT_CONFIG)
  config.betaExperience.sidePanel = beta
  return config
}

async function renderRows(config: Config, keys: { panel?: string; translate?: string }) {
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  const shortcuts = readSidePanelShortcuts([
    { name: SIDE_PANEL_COMMANDS.panel, shortcut: keys.panel ?? "" },
    { name: SIDE_PANEL_COMMANDS.translate, shortcut: keys.translate ?? "" },
  ])
  render(
    <Provider store={store}>
      <SidePanelShortcutsContext value={shortcuts}>
        <SidePanelShortcutRows />
      </SidePanelShortcutsContext>
    </Provider>,
  )
}

function row(id: string) {
  return document.getElementById(id)!
}

function keyCaps(element: HTMLElement) {
  return [...element.querySelectorAll('[data-slot="kbd"]')].map((kbd) => kbd.textContent)
}

describe("the side panel's shortcuts", () => {
  it("shows each key as the browser has it, or that it has none", async () => {
    await renderRows(sidePanelConfig(), { panel: "Alt+Shift+S" })

    expect(keyCaps(row("side-panel-shortcut"))).toEqual(formatHotkeyParts("Alt+Shift+S"))
    expect(keyCaps(row("side-panel-translate-shortcut"))).toEqual([])
    expect(
      within(row("side-panel-translate-shortcut")).getByText("options.shortcuts.sidePanel.notSet"),
    ).toBeInTheDocument()
  })

  it("shows the browser's own text for keys it can't read", async () => {
    await renderRows(sidePanelConfig(), { panel: "Strg+Umschalt+S" })

    expect(keyCaps(row("side-panel-shortcut"))).toEqual(["Strg+Umschalt+S"])
  })

  it("sends the user to Chrome's shortcut settings to change a key", async () => {
    const create = vi.spyOn(fakeBrowser.tabs, "create")
    await renderRows(sidePanelConfig(), { panel: "Alt+Shift+S" })

    fireEvent.click(
      within(row("side-panel-shortcut")).getByRole("button", {
        name: "options.shortcuts.sidePanel.change",
      }),
    )

    expect(create).toHaveBeenCalledWith({ url: "chrome://extensions/shortcuts" })
  })

  it("sends the user to Edge's own settings in Edge, which runs the Chrome build", async () => {
    const chromeUserAgent = navigator.userAgent
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(`${chromeUserAgent} Edg/158.0.0.0`)
    const create = vi.spyOn(fakeBrowser.tabs, "create")
    await renderRows(sidePanelConfig(), { panel: "Alt+Shift+S" })

    fireEvent.click(
      within(row("side-panel-translate-shortcut")).getByRole("button", {
        name: "options.shortcuts.sidePanel.change",
      }),
    )

    expect(create).toHaveBeenCalledWith({ url: "edge://extensions/shortcuts" })
  })

  it("opens Firefox's shortcut settings in Firefox", async () => {
    vi.stubEnv("BROWSER", "firefox")
    const openShortcutSettings = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    Object.assign(fakeBrowser.commands, { openShortcutSettings })
    await renderRows(sidePanelConfig(), { panel: "Alt+Shift+S" })

    fireEvent.click(
      within(row("side-panel-shortcut")).getByRole("button", {
        name: "options.shortcuts.sidePanel.change",
      }),
    )

    expect(openShortcutSettings).toHaveBeenCalledOnce()
  })

  it("flags a page shortcut on the same keys", async () => {
    const config = sidePanelConfig()
    config.pageTranslation.page.shortcut = "Alt+Shift+S"
    await renderRows(config, { panel: "Alt+Shift+S" })

    expect(
      within(row("side-panel-shortcut")).getByText(/^options\.shortcuts\.clash:/),
    ).toHaveTextContent("options.shortcuts.clash:options.shortcuts.pageTranslation.title")
  })

  it("is left out while the side panel beta is off", async () => {
    await renderRows(sidePanelConfig({ beta: false }), { panel: "Alt+Shift+S" })

    expect(screen.queryByText("options.shortcuts.sidePanel.title")).toBeNull()
  })
})
