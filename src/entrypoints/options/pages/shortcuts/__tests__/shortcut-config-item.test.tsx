// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  DEFAULT_SIDE_PANEL_COMMAND_KEYS,
  SIDE_PANEL_COMMANDS,
} from "@/utils/constants/side-panel-commands"
import { readSidePanelShortcuts } from "@/utils/side-panel-shortcuts"
import { findShortcutOwner, getActionShortcutId, getShortcutBindings } from "../shortcut-bindings"
import { ShortcutConfigItem } from "../shortcut-config-item"
import { SidePanelShortcutsContext } from "../side-panel-shortcuts"

const toastAdd = vi.hoisted(() => vi.fn<(toast: unknown) => void>())
const difficultWordsOpen = vi.hoisted(() => ({ value: true }))

// Shows the substitutions, so a message can be checked for the shortcut it names.
vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, substitutions?: string[]) =>
      substitutions ? `${key}:${substitutions.join("|")}` : key,
  },
}))

vi.mock("@/components/ui/base-ui/toast", () => ({ toastManager: { add: toastAdd } }))

vi.mock("../../difficult-words/access", () => ({
  useIsDifficultWordsOpen: () => difficultWordsOpen.value,
}))

afterEach(() => {
  toastAdd.mockClear()
  difficultWordsOpen.value = true
  fakeBrowser.reset()
})

/** The side panel's keys as the browser has them by default. */
const defaultSidePanelShortcuts = readSidePanelShortcuts([
  { name: SIDE_PANEL_COMMANDS.panel, shortcut: DEFAULT_SIDE_PANEL_COMMAND_KEYS.panel },
  { name: SIDE_PANEL_COMMANDS.translate, shortcut: DEFAULT_SIDE_PANEL_COMMAND_KEYS.translate },
])

async function renderItem(
  config: Config,
  shortcut: string,
  onChange = vi.fn<(shortcut: string) => void>(),
  sidePanel: ReturnType<typeof readSidePanelShortcuts> | null = null,
) {
  // The config atom reloads from storage once mounted.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  render(
    <Provider store={store}>
      <SidePanelShortcutsContext value={sidePanel}>
        <ShortcutConfigItem
          id="selection-speak-shortcut"
          title="Speak"
          description="Reads aloud"
          shortcut={shortcut}
          onChange={onChange}
        />
      </SidePanelShortcutsContext>
    </Provider>,
  )
  return onChange
}

function record(keys: { key: string; altKey?: boolean; shiftKey?: boolean; code?: string }) {
  const input = screen.getByPlaceholderText("shortcutKeySelector.placeholder")
  fireEvent.focus(input)
  fireEvent.keyDown(document, keys)
}

describe("shortcut bindings", () => {
  it("lists every page shortcut and every action, built-in or custom", () => {
    const config = structuredClone(DEFAULT_CONFIG)
    config.selectionToolbar.customActions = [
      {
        id: "custom-1",
        name: "Mine",
        icon: "tabler:star",
        providerId: "openai-default",
        systemPrompt: "",
        prompt: "",
        outputSchema: [{ id: "f", name: "f", type: "string", description: "" }],
      },
    ]

    const bindings = getShortcutBindings(config, { difficultWords: true })

    expect(bindings.map((binding) => binding.id)).toEqual([
      "page-translation-shortcut",
      "translation-mode-shortcut",
      "difficult-words-shortcut",
      "selection-translation-shortcut",
      "selection-speak-shortcut",
      "selection-annotation-shortcut",
      "selection-annotation-mode-shortcut",
      "subtitles-toggle-shortcut",
      "translation-hub-shortcut",
      getActionShortcutId("default-dictionary"),
      getActionShortcutId("default-sentence-analysis"),
      getActionShortcutId("default-improve-writing"),
      getActionShortcutId("custom-1"),
    ])
    expect(bindings.at(-1)?.shortcut).toBe("")
  })

  it("lists the hover translation shortcut only while hover translation uses it", () => {
    const config = structuredClone(DEFAULT_CONFIG)
    config.pageTranslation.node.shortcut = "Alt+Shift+K"
    const paragraphBinding = (bindings: ReturnType<typeof getShortcutBindings>) =>
      bindings.find((binding) => binding.id === "node-translation-shortcut")

    expect(paragraphBinding(getShortcutBindings(config, { difficultWords: true }))).toBeUndefined()

    config.pageTranslation.node.hotkey = "custom"
    expect(paragraphBinding(getShortcutBindings(config, { difficultWords: true }))).toEqual({
      id: "node-translation-shortcut",
      title: "options.shortcuts.nodeTranslation.title",
      shortcut: "Alt+Shift+K",
    })
  })

  it("lists the input translation shortcut only while input translation uses it", () => {
    const config = structuredClone(DEFAULT_CONFIG)
    config.inputTranslation.shortcut = "Alt+Shift+K"
    const inputBinding = (bindings: ReturnType<typeof getShortcutBindings>) =>
      bindings.find((binding) => binding.id === "input-translation-shortcut")

    expect(inputBinding(getShortcutBindings(config, { difficultWords: true }))).toBeUndefined()

    config.inputTranslation.hotkey = "custom"
    expect(inputBinding(getShortcutBindings(config, { difficultWords: true }))).toEqual({
      id: "input-translation-shortcut",
      title: "options.shortcuts.inputTranslation.title",
      shortcut: "Alt+Shift+K",
    })
  })

  it("starts the custom shortcuts and the side panel's on keys no other default has", () => {
    const config = structuredClone(DEFAULT_CONFIG)
    config.pageTranslation.node.hotkey = "custom"
    config.inputTranslation.hotkey = "custom"
    const bindings = getShortcutBindings(config, {
      difficultWords: true,
      sidePanel: defaultSidePanelShortcuts,
    })
    expect(bindings.map((binding) => binding.id)).toEqual(
      expect.arrayContaining(["side-panel-shortcut", "side-panel-translate-shortcut"]),
    )

    for (const binding of bindings) {
      expect(findShortcutOwner(bindings, binding.id, binding.shortcut)).toBeUndefined()
    }
  })

  it("lists the difficult words shortcut only for an account that can use it", () => {
    const ids = (difficultWords: boolean) =>
      getShortcutBindings(structuredClone(DEFAULT_CONFIG), { difficultWords }).map(
        (binding) => binding.id,
      )

    expect(ids(true)).toContain("difficult-words-shortcut")
    expect(ids(false)).not.toContain("difficult-words-shortcut")
  })
})

describe("ShortcutConfigItem", () => {
  it("turns down a key another shortcut has, naming that shortcut", async () => {
    const onChange = await renderItem(structuredClone(DEFAULT_CONFIG), "Alt+Shift+R")

    record({ key: "t", altKey: true, code: "KeyT" })

    await waitFor(() => {
      expect(toastAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: expect.stringMatching(
            /^options\.shortcuts\.taken:.+\|options\.shortcuts\.selectionTranslation\.title$/,
          ),
        }),
      )
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it("saves a key no other shortcut has", async () => {
    const onChange = await renderItem(structuredClone(DEFAULT_CONFIG), "Alt+Shift+R")

    record({ key: "k", altKey: true, shiftKey: true, code: "KeyK" })

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith("Alt+Shift+K")
    })
    expect(toastAdd).not.toHaveBeenCalled()
  })

  it("turns down the difficult words key for an account that can use it", async () => {
    const onChange = await renderItem(structuredClone(DEFAULT_CONFIG), "Alt+Shift+R")

    record({ key: "v", altKey: true, shiftKey: true, code: "KeyV" })

    await waitFor(() => {
      expect(toastAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          title: expect.stringMatching(/\|options\.shortcuts\.difficultWords\.title$/),
        }),
      )
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it("lets another shortcut have the difficult words key while the account cannot use it", async () => {
    difficultWordsOpen.value = false
    const onChange = await renderItem(structuredClone(DEFAULT_CONFIG), "Alt+Shift+R")

    record({ key: "v", altKey: true, shiftKey: true, code: "KeyV" })

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith("Alt+Shift+V")
    })
    expect(toastAdd).not.toHaveBeenCalled()
  })

  it("turns down the side panel's key, which the browser takes before the page", async () => {
    const onChange = await renderItem(
      structuredClone(DEFAULT_CONFIG),
      "Alt+Shift+R",
      undefined,
      defaultSidePanelShortcuts,
    )

    record({ key: "s", altKey: true, shiftKey: true, code: "KeyS" })

    await waitFor(() => {
      expect(toastAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          title: expect.stringMatching(/\|options\.shortcuts\.sidePanel\.panel\.title$/),
        }),
      )
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it("flags a clash saved before the check existed", async () => {
    const config = structuredClone(DEFAULT_CONFIG)
    config.selectionToolbar.features.speak.shortcut = "Alt+Shift+D"
    await renderItem(config, "Alt+Shift+D")

    // Named after the built-in Dictionary, whose key it is.
    expect(screen.getByText(/^options\.shortcuts\.clash:/)).toHaveTextContent(
      "options.shortcuts.clash:options.selectionToolbar.customActions.templates.dictionary.name",
    )
  })
})
