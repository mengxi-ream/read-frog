import type { SiteRule } from "@/types/config/site-rules"
import { describe, expect, it } from "vitest"
import { BUILT_IN_SITE_RULES } from "@/utils/site-rules/built-in"
import { countMangaSites, getMangaAddresses, listMangaSites, searchMangaSites } from "../site-list"
import { MANGA_SITES, UNLISTED_ADDRESSES } from "../site-table"

const rule = (matches: SiteRule["matches"], manga = true): SiteRule => ({
  id: String(matches),
  matches,
  ...(manga && { manga: { images: ["img"] } }),
})

/** Each site as its name, or null, and its addresses. */
const read = (groups: ReturnType<typeof searchMangaSites>) =>
  groups.flatMap(({ sites }) => sites.map(({ name, addresses }) => [name, ...addresses]))

describe("the table of manga sites", () => {
  // Its message lists what to write down for a new rule, or to take out for one that went.
  it("has every address of the built-in manga rules once, and no other", () => {
    const written = Object.values(MANGA_SITES).flatMap((sites) =>
      sites.flatMap(([, ...addresses]) => addresses),
    )
    expect([...written, ...UNLISTED_ADDRESSES].sort()).toEqual(
      [...getMangaAddresses(BUILT_IN_SITE_RULES)].sort(),
    )
  })
})

describe("listMangaSites", () => {
  it("follows the rules as they are updated between releases", () => {
    const groups = listMangaSites([
      rule(["*://www.webtoons.com/*/viewer", "m.webtoons.com"]),
      rule(["comix.li", "comix.ws"]),
      rule("m.fanfox.net"),
      rule("https://*.new-since.example/read/*"),
      rule("newtoki*.com"),
      rule("shonenjumpplus.com", false),
    ])
    expect(read(groups)).toEqual([
      ["Comix", "comix.li", "comix.ws"],
      // Its desktop site has no rule.
      ["Manga Fox", "m.fanfox.net"],
      ["WEBTOON", "webtoons.com"],
      [null, "new-since.example"],
    ])
    expect(groups.find(({ id }) => id === "other")!.sites).toHaveLength(1)
    expect(countMangaSites(groups)).toBe(4)
  })
})

describe("searchMangaSites", () => {
  const groups = listMangaSites(BUILT_IN_SITE_RULES)
  const search = (query: string) => read(searchMangaSites(groups, query))

  it.each([
    ["a name typed with a half-width sign", "ジャンプ+", ["少年ジャンプ＋", "shonenjumpplus.com"]],
    ["words the address has as one", "Comic Days", ["コミックDAYS", "comic-days.com"]],
    [
      "a page's address, on a host the rules know by a pattern",
      "https://mangaplus.shueisha.co.jp/viewer/1000486?from=home",
      ["MANGA Plus", "mangaplus.shueisha.*"],
    ],
    ["a mobile page's address", "https://m.webtoons.com/en/x", ["WEBTOON", "webtoons.com"]],
    [
      "an address without its ending yet",
      "https://www.shonenjumpplus",
      ["少年ジャンプ＋", "shonenjumpplus.com"],
    ],
    [
      "a page's address, where only the mobile site has a rule",
      "https://m.fanfox.net/manga/x/v01/c001/1.html",
      ["Manga Fox", "m.fanfox.net"],
    ],
    ["the desktop site's address, to its mobile one", "fanfox.net", ["Manga Fox", "m.fanfox.net"]],
    // Its reader is on another host.
    [
      "the address of a page that isn't in its reader",
      "https://www.amazon.co.jp/dp/B00JGI56B0",
      [
        "Kindle",
        "read.amazon.co.jp",
        "read.amazon.com",
        "read.amazon.co.uk",
        "read.amazon.ca",
        "read.amazon.com.au",
        "read.amazon.in",
        "lesen.amazon.de",
        "lire.amazon.fr",
        "leer.amazon.es",
        "leggi.amazon.it",
        "ler.amazon.com.br",
      ],
    ],
  ])("finds a site by %s", (_, query, site) => {
    expect(search(query)).toEqual([site])
  })

  it("finds none for a page of a desktop site where only the mobile one has a rule", () => {
    expect(search("https://fanfox.net/manga/x/v01/c001/1.html")).toEqual([])
  })

  it("puts the address that was looked up first", () => {
    expect(search("comix.ws")).toEqual([["Comix", "comix.ws", "comix.to", "comix.li"]])
  })

  it("has no group without a site, and all of them for nothing typed", () => {
    expect(searchMangaSites(groups, "no-such-site.example")).toEqual([])
    expect(searchMangaSites(groups, "  ")).toBe(groups)
  })
})
