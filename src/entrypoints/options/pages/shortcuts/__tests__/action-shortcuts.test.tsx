// @vitest-environment jsdom
import type { ReactNode } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_SYNC_LOCKED_STORAGE_KEY } from "@/utils/config-sync/constants"
import { configSyncLockedAtom } from "@/utils/config-sync/locked"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { ActionShortcuts } from "../action-shortcuts"

// Only which actions get a key field matters here.
vi.mock("../shortcut-config-item", () => ({
  ShortcutConfigItem: ({ title }: { title: ReactNode }) => (
    <div data-testid="action-shortcut">{title}</div>
  ),
}))

afterEach(() => {
  cleanup()
  fakeBrowser.reset()
})

async function renderShortcuts(locked: string[]) {
  const config = structuredClone(DEFAULT_CONFIG)
  config.selectionToolbar.customActions = [
    {
      ...structuredClone(getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar)),
      id: "mine",
      name: "Mine",
    },
  ]
  // What the config and the locked list read once mounted.
  await fakeBrowser.storage.local.set({
    [CONFIG_STORAGE_KEY]: config,
    [CONFIG_SYNC_LOCKED_STORAGE_KEY]: locked,
  })
  const store = createStore()
  store.set(configAtom, config)
  store.set(configSyncLockedAtom, new Set(locked))
  render(
    <Provider store={store}>
      <ActionShortcuts />
    </Provider>,
  )
}

describe("the action shortcuts", () => {
  it("have a key field for each action", async () => {
    await renderShortcuts([])

    expect(screen.getByText("Mine")).toBeInTheDocument()
  })

  // A newer build changed it: this build does not change it (`locked.ts`).
  it("leave out an action that needs an update", async () => {
    await renderShortcuts(["ai_action/mine"])

    expect(screen.queryByText("Mine")).not.toBeInTheDocument()
    expect(screen.getAllByTestId("action-shortcut").length).toBeGreaterThan(0)
  })
})
