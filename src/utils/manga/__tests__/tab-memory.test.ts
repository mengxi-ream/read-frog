import type { MangaTabChange, MangaTabMemory } from "../protocol"
import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { getAutoTranslatePatterns } from "../site"
import { changeMangaTabMemory, EMPTY_MANGA_TAB_MEMORY, isOffInMangaTab } from "../tab-memory"

const CONFIG = {
  ...DEFAULT_CONFIG,
  manga: {
    ...DEFAULT_CONFIG.manga,
    autoTranslatePatterns: [
      "*.mangaplus.shueisha.co.jp",
      "*.zebrack-comic.shueisha.co.jp",
      "*.webtoons.com",
      "*.fanbox.cc",
    ],
  },
}

const listedAs = (host: string) => getAutoTranslatePatterns(CONFIG, `https://${host}/read/1`)

/** What the tab remembers after `changes` on the pages of these hosts, one after the other. */
function after(...changes: [host: string, kind: MangaTabChange["kind"]][]): MangaTabMemory {
  return changes.reduce(
    (memory, [host, kind]) =>
      changeMangaTabMemory(memory, { kind, host, listedAs: listedAs(host) }),
    EMPTY_MANGA_TAB_MEMORY,
  )
}

describe("what a tab remembers of manga translation", () => {
  it.each([
    ["the site's other hosts", "www.webtoons.com", ["m.webtoons.com", "webtoons.com"]],
    ["all that the list has as one site", "one.fanbox.cc", ["two.fanbox.cc", "www.fanbox.cc"]],
  ])("is off for %s too, whatever came on other sites, until it is on again", (_, off, others) => {
    const memory = after(
      [off, "off"],
      ["mangaplus.shueisha.co.jp", "on"],
      ["mangaplus.shueisha.co.jp", "ranOut"],
      ["zebrack-comic.shueisha.co.jp", "on"],
      ["zebrack-comic.shueisha.co.jp", "ended"],
    )
    for (const host of [off, ...others]) {
      expect(isOffInMangaTab(memory, listedAs(host))).toBe(true)
      const onAgain = changeMangaTabMemory(memory, { kind: "on", host, listedAs: listedAs(host) })
      expect(isOffInMangaTab(onAgain, listedAs(off))).toBe(false)
    }
  })

  it("tells the sites of one publisher apart, where the list has each", () => {
    const memory = after(
      ["mangaplus.shueisha.co.jp", "off"],
      ["zebrack-comic.shueisha.co.jp", "on"],
    )
    expect(isOffInMangaTab(memory, listedAs("zebrack-comic.shueisha.co.jp"))).toBe(false)
    expect(isOffInMangaTab(memory, listedAs("mangaplus.shueisha.co.jp"))).toBe(true)
  })

  it("is that the credit is spent, until it is on again or another account may come", () => {
    const memory = after(
      ["www.webtoons.com", "on"],
      ["www.webtoons.com", "ranOut"],
      ["www.webtoons.com", "off"],
    )
    expect(memory).toMatchObject({ on: null, ranOut: true })
    for (const kind of ["on", "ended"] as const) {
      const change = { kind, host: "one.fanbox.cc", listedAs: [] }
      expect(changeMangaTabMemory(memory, change).ranOut).toBe(false)
    }
  })
})
