// @vitest-environment jsdom
import type { PopupModeSwitch } from "@/utils/experiments/popup-mode-switch"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { sendMessage } from "@/utils/message"
import { popupModeSwitchAtom } from "../../atoms/popup-mode-switch"
import { TranslateControls } from "../translate-controls"

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  onMessage: vi.fn<(...args: unknown[]) => void>(),
}))
vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("../translate-button", () => ({ default: () => null }))
vi.mock("../translation-mode-selector", () => ({ default: () => <i data-testid="mode-icon" /> }))

const TEST_ARM: PopupModeSwitch = { variant: "test", running: true }
const MODE = (name: string) => new RegExp(`^popup\\.translationModeMenu\\.${name}\\.name`)

async function renderControls(
  experiment: PopupModeSwitch | null,
  providerId = "google-translate-default",
) {
  const config = structuredClone(DEFAULT_CONFIG)
  config.pageTranslation.mode = "bilingual"
  config.pageTranslation.providerId = providerId
  // The config atom rereads storage when it mounts.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  store.set(popupModeSwitchAtom, experiment)
  render(
    <Provider store={store}>
      <TranslateControls />
    </Provider>,
  )
  return { mode: () => store.get(configAtom).pageTranslation.mode }
}

async function pick(mode: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button"))
  })
  const item = await screen.findByRole("menuitemradio", { name: MODE(mode) })
  await act(async () => {
    fireEvent.click(item)
  })
  return item
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.mocked(sendMessage).mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  fakeBrowser.reset()
})

describe("TranslateControls", () => {
  it.each(["control", "test"] as const)("reports the %s arm as shown", async (variant) => {
    await renderControls({ variant, running: true })

    expect(sendMessage).toHaveBeenCalledExactlyOnceWith("popupModeSwitchShown", { armShown: true })
  })

  it.each(["control", "test"] as const)(
    "shows the icon instead of the %s arm while the experiment isn't running, and says so",
    async (variant) => {
      await renderControls({ variant, running: false })

      expect(screen.getByTestId("mode-icon")).toBeInTheDocument()
      expect(sendMessage).toHaveBeenCalledExactlyOnceWith("popupModeSwitchShown", {
        armShown: false,
      })
    },
  )

  it("reports nothing for an install without an arm", async () => {
    await renderControls(null)

    expect(sendMessage).not.toHaveBeenCalled()
  })

  it("counts a switch to the other mode, but not picking the mode it is in", async () => {
    const { mode } = await renderControls(TEST_ARM)
    vi.mocked(sendMessage).mockClear()

    await pick("bilingual")
    expect(sendMessage).not.toHaveBeenCalled()

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    await pick("translationOnly")
    expect(mode()).toBe("translationOnly")
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith("trackTranslationModeChangedEvent", {
      event: "translation_mode_changed",
      properties: { translation_mode: "translationOnly", surface: "popup" },
    })
  })

  it("keeps translation only out of reach for a provider that can't do it, and says why", async () => {
    const { mode } = await renderControls(TEST_ARM, "microsoft-translate-default")
    vi.mocked(sendMessage).mockClear()

    const item = await pick("translationOnly")

    expect(item).toHaveTextContent(
      "options.translation.preference.translationMode.providerNotSupported",
    )
    expect(mode()).toBe("bilingual")
    expect(sendMessage).not.toHaveBeenCalled()
  })
})
