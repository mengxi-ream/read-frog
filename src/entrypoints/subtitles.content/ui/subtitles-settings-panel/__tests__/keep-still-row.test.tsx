// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { SubtitlesStyle } from "@/types/config/subtitles"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { DEFAULT_BACKGROUND_OPACITY } from "@/utils/constants/subtitles"
import {
  subtitlesSettingsPanelOpenAtom,
  subtitlesSettingsPanelViewAtom,
  subtitlesStore,
} from "../../../atoms"
import { SubtitlesProviders } from "../../subtitles-ui-context"
import { SubtitlesSettingsPanel } from "../index"

const LABEL = "options.videoSubtitles.style.keepStillWhenControlsAppear"

async function renderStyleWith(style: Partial<SubtitlesStyle>) {
  const config: Config = {
    ...DEFAULT_CONFIG,
    videoSubtitles: {
      ...DEFAULT_CONFIG.videoSubtitles,
      style: { ...DEFAULT_CONFIG.videoSubtitles.style, ...style },
    },
  }
  // The config atom rereads storage as it mounts, so storage has to hold the config too.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  subtitlesStore.set(configAtom, config)
  subtitlesStore.set(subtitlesSettingsPanelOpenAtom, true)
  subtitlesStore.set(subtitlesSettingsPanelViewAtom, "style")
  render(
    <SubtitlesProviders
      adapter={
        {
          platform: "youtube",
          embedded: false,
          supportsAiSubtitles: false,
          supportsSidebar: false,
          getControlsConfig: () => undefined,
          toggleSubtitlesManually: vi.fn<(enabled: boolean) => void>(),
        } as any
      }
    >
      <SubtitlesSettingsPanel />
    </SubtitlesProviders>,
  )
}

async function storedStyle() {
  const { [CONFIG_STORAGE_KEY]: config } = await fakeBrowser.storage.local.get(CONFIG_STORAGE_KEY)
  return (config as Config).videoSubtitles.style
}

describe("the subtitle style page's keep still switch", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    )
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it("turns keeping still on and back off, in every display mode", async () => {
    await renderStyleWith({ displayMode: "originalOnly" })

    const keepStill = screen.getByRole("switch", { name: LABEL })
    expect(keepStill).not.toBeChecked()

    fireEvent.click(keepStill)
    await waitFor(async () => {
      expect((await storedStyle()).keepStillWhenControlsAppear).toBe(true)
    })

    fireEvent.click(screen.getByRole("switch", { name: LABEL }))
    await waitFor(async () => {
      expect((await storedStyle()).keepStillWhenControlsAppear).toBe(false)
    })
  })

  it("is turned off by the General group's reset, with the background opacity", async () => {
    await renderStyleWith({
      keepStillWhenControlsAppear: true,
      container: { backgroundOpacity: 30 },
    })
    expect(screen.getByRole("switch", { name: LABEL })).toBeChecked()

    const general = screen.getByText("options.videoSubtitles.style.generalSettings")
    const reset = general.parentElement!.querySelector("button")!
    fireEvent.click(reset)

    await waitFor(async () => {
      const style = await storedStyle()
      expect(style.keepStillWhenControlsAppear).toBe(false)
      expect(style.container.backgroundOpacity).toBe(DEFAULT_BACKGROUND_OPACITY)
    })
    expect(screen.getByRole("switch", { name: LABEL })).not.toBeChecked()
  })
})
