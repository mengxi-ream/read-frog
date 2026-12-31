import type { PopupHost } from "../../host/types"
import type { Config } from "@/types/config/config"
import type { MangaTabState } from "@/utils/manga/protocol"
import { createStore } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_SCHEMA_VERSION, DEFAULT_CONFIG } from "@/utils/constants/config"
import { setPopupHost } from "../../host"
import { toolbarPopupHost } from "../../host/toolbar"
import { mangaTabAtom, NO_MANGA_TAB, setMangaStartsByItselfAtom } from "../manga"

const setMangaEnabled = vi.fn<PopupHost["setMangaEnabled"]>()
const close = vi.fn<PopupHost["close"]>()

/** The popup over a page of `url`, whose manga is or isn't translated, with `patterns` listed. */
async function openPopup(url: string, tab: Partial<MangaTabState> = {}, patterns: string[] = []) {
  const manga = { ...DEFAULT_CONFIG.manga, autoTranslatePatterns: patterns }
  const config: Config = { ...DEFAULT_CONFIG, manga }
  await storage.setItem("local:config", config)
  await storage.setMeta("local:config", { schemaVersion: CONFIG_SCHEMA_VERSION })
  setPopupHost({
    ...toolbarPopupHost,
    readTab: async () => ({ id: 7, url }),
    setMangaEnabled,
    close,
  })
  const store = createStore()
  store.set(configAtom, config)
  store.set(mangaTabAtom, { ...NO_MANGA_TAB, available: true, ...tab })
  return {
    flip: (checked: boolean) => store.set(setMangaStartsByItselfAtom, checked),
    tab: () => store.get(mangaTabAtom),
    listed: () => store.get(configAtom).manga.autoTranslatePatterns,
  }
}

beforeEach(() => {
  fakeBrowser.reset()
  setMangaEnabled.mockImplementation(async () => ({
    available: true,
    enabled: true,
    startsByItself: true,
    adapted: false,
  }))
})

afterEach(() => {
  setPopupHost(toolbarPopupHost)
  vi.clearAllMocks()
})

describe("always translate manga here", () => {
  it("lists the site, and translates the page the popup is over", async () => {
    const popup = await openPopup("https://shonenjumpplus.com/episode/1", {}, ["comic-days.com"])
    await popup.flip(true)

    expect(popup.listed()).toEqual(["comic-days.com", "*.shonenjumpplus.com"])
    expect(setMangaEnabled).toHaveBeenCalledExactlyOnceWith(7, true)
    expect(popup.tab()).toMatchObject({ enabled: true, startsByItself: true })
    expect(close).not.toHaveBeenCalled()
  })

  // The page says what is missing, a login or pages, where the popup would be over it.
  it("closes when the page can't be translated", async () => {
    setMangaEnabled.mockResolvedValue({ ...NO_MANGA_TAB, available: true, startsByItself: true })
    const popup = await openPopup("https://shonenjumpplus.com/episode/1")
    await popup.flip(true)

    expect(popup.listed()).toEqual(["*.shonenjumpplus.com"])
    expect(close).toHaveBeenCalledExactlyOnceWith({ returnFocus: false })
  })

  it("takes off every entry the site is under, and leaves the page as it is", async () => {
    const popup = await openPopup(
      "https://www.webtoons.com/en/action/x/viewer",
      { enabled: true, startsByItself: true },
      ["*.webtoons.com", "comic-days.com", "www.webtoons.com/en/*"],
    )
    await popup.flip(false)

    expect(popup.listed()).toEqual(["comic-days.com"])
    expect(popup.tab()).toMatchObject({ enabled: true, startsByItself: false })
    expect(setMangaEnabled).not.toHaveBeenCalled()
  })
})
