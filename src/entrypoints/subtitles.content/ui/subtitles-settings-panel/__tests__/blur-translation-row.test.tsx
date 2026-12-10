// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { SubtitlesStyle } from "@/types/config/subtitles"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  subtitlesSettingsPanelOpenAtom,
  subtitlesSettingsPanelViewAtom,
  subtitlesStore,
} from "../../../atoms"
import { SubtitlesProviders } from "../../subtitles-ui-context"
import { SubtitlesSettingsPanel } from "../index"

const LABEL = "options.videoSubtitles.style.blurTranslation"

async function renderSettingsWith(style: Partial<SubtitlesStyle>) {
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
  subtitlesStore.set(subtitlesSettingsPanelViewAtom, "settings")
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

describe("the settings page's blur translation switch", () => {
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

  it("turns blur translation on and back off", async () => {
    await renderSettingsWith({ displayMode: "bilingual" })

    const blur = screen.getByRole("switch", { name: LABEL })
    expect(blur).not.toBeChecked()

    fireEvent.click(blur)
    await waitFor(async () => {
      expect((await storedStyle()).blurTranslation).toBe(true)
    })

    fireEvent.click(screen.getByRole("switch", { name: LABEL }))
    await waitFor(async () => {
      expect((await storedStyle()).blurTranslation).toBe(false)
    })
  })

  it("is there whenever the translation shows, and gone when only the original does", async () => {
    await renderSettingsWith({ displayMode: "translationOnly" })
    expect(screen.getByRole("switch", { name: LABEL })).toBeInTheDocument()
    cleanup()

    await renderSettingsWith({ displayMode: "originalOnly" })
    expect(screen.queryByRole("switch", { name: LABEL })).toBeNull()
  })
})
