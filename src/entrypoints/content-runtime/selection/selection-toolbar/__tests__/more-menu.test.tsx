// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { PAGE_SELECTION_SURFACE, SelectionSurfaceContext } from "../../selection-surface"
import { DropEvent } from "../close-button"
import { SelectionToolbarMoreMenu } from "../more-menu"

const mocks = vi.hoisted(() => ({
  openToolbarTranslation: vi.fn<(anchor: HTMLElement | null) => void>(),
  openToolbarCustomAction: vi.fn<(actionId: string, anchor: HTMLElement | null) => void>(),
  toggleSpeech: vi.fn<() => boolean>(() => true),
  isPhone: vi.fn<() => boolean>(() => false),
}))

vi.mock("@/utils/side-panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/side-panel")>()),
  isPhoneOrTabletBrowser: mocks.isPhone,
}))

vi.mock("../../annotation/provider", () => ({
  useAnnotation: () => ({ enabled: false, mode: false, setMode: () => {} }),
}))

vi.mock("../translate-button/provider", () => ({
  useSelectionTranslationPopover: () => ({ openToolbarTranslation: mocks.openToolbarTranslation }),
}))

vi.mock("../custom-action-button/context", () => ({
  useSelectionCustomActionPopover: () => ({
    openToolbarCustomAction: mocks.openToolbarCustomAction,
  }),
}))

vi.mock("../speak-button", () => ({
  useSelectionSpeech: () => ({
    isFetching: false,
    isPlaying: false,
    label: "Speak",
    toggle: mocks.toggleSpeech,
  }),
}))

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  fakeBrowser.reset()
})

// The stored config too: the config atom reloads it once mounted.
async function renderMenu(surface = PAGE_SELECTION_SURFACE) {
  const store = createStore()
  const config = structuredClone(DEFAULT_CONFIG)
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  store.set(configAtom, config)
  render(
    <Provider store={store}>
      <TooltipProvider>
        <SelectionSurfaceContext value={surface}>
          <SelectionToolbarMoreMenu />
        </SelectionSurfaceContext>
      </TooltipProvider>
    </Provider>,
  )
}

const trigger = () => screen.getByRole("button", { name: i18n.t("action.moreActions") })

async function openMenu() {
  fireEvent.click(trigger())
  await waitFor(() => expect(document.querySelector("[data-item-id]")).not.toBeNull())
}

const row = (id: string) => document.querySelector<HTMLElement>(`[data-item-id="${id}"]`)!

describe("SelectionToolbarMoreMenu", () => {
  it("runs an item from its row, anchored at the menu's button, and closes", async () => {
    const dropdownStates: boolean[] = []
    const onDropdown = (event: Event) =>
      dropdownStates.push(Boolean((event as CustomEvent).detail?.open))
    window.addEventListener(DropEvent, onDropdown)
    await renderMenu()

    await openMenu()
    const dictionary = getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar)
    fireEvent.click(within(row("default-dictionary")).getByText(dictionary.name))
    expect(mocks.openToolbarCustomAction).toHaveBeenCalledWith("default-dictionary", trigger())

    await openMenu()
    fireEvent.click(within(row("translate")).getByText(i18n.t("action.translation")))
    expect(mocks.openToolbarTranslation).toHaveBeenCalledWith(trigger())

    await openMenu()
    fireEvent.click(within(row("speak")).getByText("Speak"))
    expect(mocks.toggleSpeech).toHaveBeenCalledOnce()

    // Open and closed each time, so the toolbar stays up only while it is open.
    expect(dropdownStates).toEqual([true, false, true, false, true, false])
    window.removeEventListener(DropEvent, onDropdown)
  })

  it.each([
    { kind: "page", isPage: true },
    { kind: "panel", isPage: false },
  ] as const)("hides a phone's bar over the $kind's text as far as that goes", async (surface) => {
    mocks.isPhone.mockReturnValue(true)
    onTestFinished(() => void mocks.isPhone.mockReturnValue(false))
    await renderMenu({ ...PAGE_SELECTION_SURFACE, kind: surface.kind })
    await openMenu()

    fireEvent.click(screen.getByText(i18n.t("options.selectionToolbar.closeMenu.title")))

    const isOffered = (text: string) => screen.queryByText(text) !== null
    expect(isOffered(i18n.t("hideMenu.untilReload"))).toBe(surface.isPage)
    expect(isOffered(i18n.t("hideMenu.onSite", [window.location.hostname]))).toBe(surface.isPage)
    expect(isOffered(i18n.t("hideMenu.onAllSites"))).toBe(true)
  })
})
