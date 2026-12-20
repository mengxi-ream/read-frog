// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { i18n } from "@/utils/i18n"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { isSelectionToolbarHiddenUntilReloadAtom } from "../atoms"
import { CloseButton } from "../close-button"

const { sendMessageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(...args: any[]) => any>(async () => undefined),
}))

vi.mock("@/utils/message", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/message")>()),
  sendMessage: sendMessageMock,
}))

afterEach(() => {
  cleanup()
  fakeBrowser.reset()
})

// The stored config too: the config atom reloads it once mounted.
async function renderCloseButton(edit?: (config: Config) => void) {
  const store = createStore()
  const config = structuredClone(DEFAULT_CONFIG)
  edit?.(config)
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  store.set(configAtom, config)
  // The menu portals into the content UI's shadow wrapper.
  render(
    <ShadowWrapperContext value={document.body}>
      <Provider store={store}>
        <CloseButton />
      </Provider>
    </ShadowWrapperContext>,
  )
  return store
}

async function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "Close selection toolbar" }))
  await waitFor(() => expect(screen.getByText(i18n.t("hideMenu.untilReload"))).toBeInTheDocument())
}

async function choose(key: Parameters<typeof i18n.t>[0]) {
  await openMenu()
  fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(key) }))
}

describe("selection toolbar close menu", () => {
  it("hides the toolbar until reload without changing a setting", async () => {
    const store = await renderCloseButton()
    const before = store.get(configFieldsAtomMap.selectionToolbar)

    await choose("hideMenu.untilReload")

    expect(store.get(isSelectionToolbarHiddenUntilReloadAtom)).toBe(true)
    // So the toolbars in the page's other frames hide too.
    expect(sendMessageMock).toHaveBeenCalledWith("hideSelectionToolbarUntilReload", undefined)
    expect(store.get(configFieldsAtomMap.selectionToolbar)).toEqual(before)
  })

  it("adds this site the way the popup's per-site switches do, once", async () => {
    const host = window.location.hostname
    const store = await renderCloseButton((config) => {
      config.selectionToolbar.disabledSelectionToolbarPatterns = ["github.com"]
    })

    await choose("hideMenu.onSite")

    await waitFor(() =>
      expect(
        store.get(configFieldsAtomMap.selectionToolbar).disabledSelectionToolbarPatterns,
      ).toEqual(["github.com", `*.${host}`]),
    )
    expect(store.get(isSelectionToolbarHiddenUntilReloadAtom)).toBe(false)

    await choose("hideMenu.onSite")
    await waitFor(() =>
      expect(
        store.get(configFieldsAtomMap.selectionToolbar).disabledSelectionToolbarPatterns,
      ).toEqual(["github.com", `*.${host}`]),
    )
  })

  it("hides the toolbar on all sites and leaves it on", async () => {
    const store = await renderCloseButton()

    await choose("hideMenu.onAllSites")

    await waitFor(() => expect(store.get(configFieldsAtomMap.selectionToolbar).visible).toBe(false))
    // Its keys and the context menu stay: only simple mode turns the toolbar off.
    expect(store.get(configFieldsAtomMap.selectionToolbar).enabled).toBe(true)
  })
})
