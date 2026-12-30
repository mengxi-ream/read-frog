// @vitest-environment jsdom
import type { SiteRule } from "@/types/config/site-rules"
import { describe, expect, it } from "vitest"
import { version } from "@/../package.json"
import { BUILT_IN_SITE_RULES } from "@/utils/site-rules/built-in"
import rawBuiltInRules from "@/utils/site-rules/built-in/rules.json"
import { parseRemoteSiteRule } from "@/utils/site-rules/remote/document"
import { urlMatchesRule } from "@/utils/site-rules/resolve"
import { MANGA_CANVAS_MATCHES, mangaCanvasMatchPatterns } from "../canvas-sites"
import { resolveMangaSite } from "../site"

const RAW_RULES = rawBuiltInRules as unknown as Array<Record<string, unknown>>
const MANGA_RULES = RAW_RULES.filter((rule) => "manga" in rule)
const MANGA_SITE_RULES = BUILT_IN_SITE_RULES.filter((rule) => rule.manga)

function patternsOf(rule: Pick<SiteRule, "matches">): string[] {
  return Array.isArray(rule.matches) ? rule.matches : [rule.matches]
}

/** Where a wildcard inside a host leads: every site the rule means. */
const WILDCARD_HOSTS: Record<string, string[]> = {
  "seiga.nicovideo.*": ["seiga.nicovideo.jp"],
  "sp.*.nicovideo.*": ["sp.manga.nicovideo.jp", "sp.seiga.nicovideo.jp"],
}

/** Pages a site rule's pattern matches, one for each site; "*." is a subdomain. */
function samplePages(pattern: string): string[] {
  const withScheme = /^[a-z*]+:\/\//i.test(pattern) ? pattern : `https://${pattern}`
  const [, scheme, rest] = withScheme.match(/^([a-z*]+):\/\/(.*)$/i)!
  const slash = rest!.indexOf("/")
  const host = slash === -1 ? rest! : rest!.slice(0, slash)
  const path = slash === -1 ? "/viewer/1" : rest!.slice(slash).replace(/\*/g, "1")
  const hosts = WILDCARD_HOSTS[host] ?? [host.replace(/^\*\./, "www.")]
  return hosts.map((name) => `${scheme === "*" ? "https" : scheme}://${name}${path}`)
}

/** Whether a manifest match pattern (`scheme://host/*`) matches a page. */
function manifestMatches(pattern: string, page: string): boolean {
  const [, scheme, host] = pattern.match(/^(\*|https?):\/\/([^/]+)\/\*$/)!
  const url = new URL(page)
  if (
    scheme === "*" ? !["http:", "https:"].includes(url.protocol) : url.protocol !== `${scheme}:`
  ) {
    return false
  }
  return host!.startsWith("*.")
    ? url.hostname === host!.slice(2) || url.hostname.endsWith(host!.slice(1))
    : url.hostname === host
}

/** The version a rule's `minExtensionVersion` names when it needs code that isn't released yet. */
const NEXT_VERSION = version.replace(/\d+$/, (patch) => String(Number(patch) + 1))

const MANGA_RULE_KEYS = new Set(["id", "matches", "excludeMatches", "manga", "minExtensionVersion"])

describe("the manga site list", () => {
  // A build before manga reads the published list too: it must skip these rules, not apply
  // them as translation rules.
  it("keeps every manga rule from builds before manga translation", () => {
    expect(MANGA_RULES.filter((raw) => parseRemoteSiteRule(raw, "1.71.2") !== null)).toEqual([])
  })

  it("has no manga rule that the next version would skip", () => {
    expect(MANGA_RULES.filter((raw) => parseRemoteSiteRule(raw, NEXT_VERSION) === null)).toEqual([])
  })

  // They match sites people also translate: a manga rule must change nothing there.
  it("says nothing about page translation", () => {
    const extraKeys = MANGA_RULES.flatMap((raw) =>
      Object.keys(raw)
        .filter((key) => !MANGA_RULE_KEYS.has(key))
        .map((key) => `${String(raw.id)}: ${key}`),
    )
    expect(extraKeys).toEqual([])
  })

  it("has a selector that parses for every site", () => {
    const probe = document.createDocumentFragment()
    const invalid: string[] = []
    for (const siteRule of MANGA_SITE_RULES) {
      const { images, rightToLeft } = siteRule.manga!
      for (const selector of [...images, ...(rightToLeft === undefined ? [] : [rightToLeft])]) {
        try {
          probe.querySelector(selector)
        } catch {
          invalid.push(`${siteRule.id}: ${selector}`)
        }
      }
    }
    expect(MANGA_SITE_RULES.length).toBeGreaterThan(100)
    expect(invalid).toEqual([])
  })

  // The recorder must be in the page before the site's reader draws its first page.
  it("records the canvas of every site whose reader draws on one", () => {
    const unmatched: string[] = []
    const uncovered: string[] = []
    for (const siteRule of MANGA_SITE_RULES.filter((candidate) => candidate.manga!.canvas)) {
      for (const page of patternsOf(siteRule).flatMap(samplePages)) {
        if (!urlMatchesRule(page, siteRule)) unmatched.push(`${siteRule.id}: ${page}`)
        if (!MANGA_CANVAS_MATCHES.some((match) => manifestMatches(match, page))) {
          uncovered.push(`${siteRule.id}: ${page}`)
        }
      }
    }
    expect(unmatched).toEqual([])
    expect(uncovered).toEqual([])
  })

  it("puts the recorder on no site that doesn't draw on a canvas", () => {
    const canvasHosts = new Set(
      MANGA_SITE_RULES.filter((candidate) => candidate.manga!.canvas).flatMap((siteRule) =>
        patternsOf(siteRule)
          .flatMap(samplePages)
          .map((page) => new URL(page).hostname),
      ),
    )
    const strays = MANGA_CANVAS_MATCHES.filter((match) => {
      const host = match.match(/^[^:]+:\/\/(?:\*\.)?([^/]+)\//)![1]!
      return ![...canvasHosts].some((page) => page === host || page.endsWith(`.${host}`))
    })
    expect(strays).toEqual([])
  })

  it("fails the build for a canvas site the manifest can't name", () => {
    expect(() =>
      mangaCanvasMatchPatterns([
        { id: "manga-new", matches: ["reader.*.example/*"], manga: { canvas: true } },
      ]),
    ).toThrow(/manga-new/)
  })
})

// On these sites the rest of the site shows pictures as large as a page's.
it.each([
  ["https://ganma.jp/web/reader/amakishi/54b9a4f0/0", "https://ganma.jp/web/magazine/amakishi"],
  ["https://globalcomix.com/read/a5e0b344/1", "https://globalcomix.com/c/bloom-into-you"],
  // Without the page's number, it is where the volume is sold, as the site's links have it with
  // a slash at the end.
  [
    "https://globalcomix.com/c/bloom-into-you/chapters/en/1/1",
    "https://globalcomix.com/c/bloom-into-you/chapters/en/1/",
  ],
  [
    "https://globalcomix.com/c/bloom-into-you/chapters/en/1/12",
    "https://globalcomix.com/c/bloom-into-you/chapters/en/1",
  ],
  ["https://klz9.com/some-series-chapter-222.html", "https://klz9.com/some-series"],
  // In a low window, the cover on a series' page is as high as a page.
  ["https://violetmanga.com/serena-chapter-12/", "https://violetmanga.com/comics/serena/"],
  ["https://nyraxmanga.com/serena-chapter-12/", "https://nyraxmanga.com/manga/serena/"],
  ["https://nyxscans.com/series/asha/chapter-0", "https://nyxscans.com/community"],
  [
    "https://omegascans.org/series/love-quest/chapter-3",
    "https://omegascans.org/series/love-quest",
  ],
  // Its first episode is on the series' own page.
  ["https://tapas.io/series/some-series", "https://tapas.io/comics"],
  ["https://tapas.io/episode/2084861", "https://tapas.io/menu/2"],
  ["https://jcomic.net/page/some-comic", "https://jcomic.net/cat/some-tag"],
  ["https://yanmaga.jp/viewer/comics/MADE_IN_YAMATO/e03697a8", "https://yanmaga.jp/comics/series"],
  ["https://www.lezhinus.com/en/comic/villainess_tyrant/1", "https://www.lezhinus.com/en/page/wuf"],
  ["https://renta.papy.co.jp/read/?ser=2031024&smpl=1", "https://renta.papy.co.jp/item/100716"],
  ["https://www.postype.com/@some-channel/post/23149103", "https://www.postype.com/@some-channel"],
  [
    "https://www.postype.com/en/@some-channel/post/23149103",
    "https://www.postype.com/en/@some-channel",
  ],
  ["https://takecomic.jp/episodes/some-episode", "https://takecomic.jp/series/some-series"],
  [
    "https://bs.web-viewer.honto.jp/some-book/clipstudioreader_hybrid/index.php?cgi=some-cgi",
    "https://bs.web-viewer.honto.jp/some-book/",
  ],
  ["https://yaoiscan.com/read/some-series/chapter-12", "https://yaoiscan.com/read/some-series"],
  [
    "https://yaoiscan.com/read/some-series/vol-1-chapter-3",
    "https://yaoiscan.com/read/some-series/",
  ],
])("has pages at %s, not at %s", (chapter, elsewhere) => {
  expect(resolveMangaSite(chapter, BUILT_IN_SITE_RULES, [], [])).not.toBeNull()
  expect(resolveMangaSite(elsewhere, BUILT_IN_SITE_RULES, [], [])).toBeNull()
})

// The desktop and the mobile reader moved off seiga.nicovideo.jp, which sends its readers on.
it.each(["https://manga.nicovideo.jp/watch/mg353245", "https://sp.manga.nicovideo.jp/watch/mg1"])(
  "is a canvas site where Nico Nico Manga is now: %s",
  (page) => {
    expect(resolveMangaSite(page, BUILT_IN_SITE_RULES, [], [])?.canvas).toBe(true)
  },
)

// Its reader keeps the spreads before and after beside the one on screen, with a strip of each in a
// wide window, under curtains of the site's own. The one before would be translated for nothing.
// Once it is translated it stays a page: turned back to, it would show the original for a moment.
it.each([
  {
    reading: "right to left",
    style: "flex-direction: row-reverse",
    before: "right",
    after: "left",
  },
  { reading: "left to right", style: "", before: "left", after: "right" },
])("leaves out Renta!'s spread before, until translated, read $reading", (reader) => {
  const spread = (id: string, pages: number[]) =>
    `<div class="pageWrap" id="${id}"><div class="imgWrap" style="${reader.style}">${pages
      .map((page) => `<canvas class="canvas" data-num="${page}"></canvas>`)
      .join("")}</div></div>`
  document.body.innerHTML = `<div id="viewWrap">${spread(reader.before, [2, 3])}${spread("center", [4, 5])}${spread(reader.after, [6, 7])}</div>`
  const { imageSelector } = resolveMangaSite(
    "https://renta.papy.co.jp/read/?ser=2031024",
    BUILT_IN_SITE_RULES,
    [],
    [],
  )!
  const pages = () =>
    [...document.querySelectorAll<HTMLElement>(imageSelector)].map(({ dataset }) => dataset.num)
  expect(pages()).toEqual(["4", "5", "6", "7"])
  document
    .querySelector(`#${reader.before} .imgWrap`)!
    .append(document.createElement("read-frog-manga-page"))
  expect(pages()).toEqual(["2", "3", "4", "5", "6", "7"])
  document.body.replaceChildren()
})

describe("resolveMangaSite", () => {
  const reader: SiteRule = {
    id: "manga-reader",
    matches: ["reader.example/chapter/*"],
    manga: { images: [".page img"], ignoreSources: ["loading.gif"], rightToLeft: "body.rtl" },
  }
  const readerCanvas: SiteRule = {
    id: "manga-reader-canvas",
    matches: ["reader.example/*"],
    manga: { images: ["canvas.page"], canvas: true, rightToLeft: ".horizontal" },
  }
  const translation: SiteRule = { id: "reader-translation", matches: ["reader.example"] }

  it("joins every matching rule's pages", () => {
    expect(
      resolveMangaSite(
        "https://reader.example/chapter/12",
        [reader, readerCanvas, translation],
        [],
        [],
      ),
    ).toEqual({
      ruleIds: ["manga-reader", "manga-reader-canvas"],
      imageSelector: ".page img,canvas.page",
      canvas: true,
      strips: false,
      rightToLeft: "body.rtl,.horizontal",
      ignoreSources: ["loading.gif"],
    })
  })

  it("is no manga site where no manga rule matches", () => {
    expect(resolveMangaSite("https://reader.example/", [reader, translation], [], [])).toBeNull()
    expect(resolveMangaSite("https://news.example/", [reader], [], [])).toBeNull()
  })

  it("finds nothing to read on a site's front page, unless a user's own rule says so", () => {
    const site: SiteRule = { ...reader, matches: ["reader.example"] }
    const siteAt = (url: string, ...own: SiteRule[]) => resolveMangaSite(url, [site], own, [])
    expect(siteAt("https://reader.example/")).toBeNull()
    expect(siteAt("https://reader.example/chapter/12")).not.toBeNull()
    // A reader at the root of its site tells its book in the query or the hash.
    expect(siteAt("https://reader.example/?book=B00K")).not.toBeNull()
    expect(siteAt("https://reader.example/#/chapter/12")).not.toBeNull()
    expect(siteAt("https://reader.example/", { ...site, id: "my-reader" })).not.toBeNull()
  })

  it("leaves out a built-in rule switched off on the options page", () => {
    expect(
      resolveMangaSite("https://reader.example/chapter/12", [reader], [], ["manga-reader"]),
    ).toBeNull()
  })

  it("takes a user's own rule, unless they switched it off", () => {
    const own: SiteRule = {
      id: "my-reader",
      matches: ["my-reader.example"],
      manga: { images: ["#viewer img"] },
    }
    expect(resolveMangaSite("https://my-reader.example/1", [], [own], [])?.imageSelector).toBe(
      "#viewer img",
    )
    expect(
      resolveMangaSite("https://my-reader.example/1", [], [{ ...own, enabled: false }], []),
    ).toBeNull()
  })

  // The ids go into analytics, and people type those of their own rules.
  it("names no rule of the user's own", () => {
    const own: SiteRule = { ...reader, id: "Acme's HR portal", matches: ["reader.example"] }
    const ruleIdsOn = (path: string) =>
      resolveMangaSite(`https://reader.example/${path}`, [reader], [own], [])?.ruleIds
    expect(ruleIdsOn("chapter/12")).toEqual(["manga-reader"])
    expect(ruleIdsOn("elsewhere")).toEqual([])
  })

  it("drops a selector that doesn't parse, and is no manga site with none left", () => {
    const broken: SiteRule = {
      id: "manga-broken",
      matches: ["broken.example"],
      manga: { images: ["img[", ".page img"] },
    }
    expect(resolveMangaSite("https://broken.example/1", [broken], [], [])?.imageSelector).toBe(
      ".page img",
    )
    expect(
      resolveMangaSite(
        "https://broken.example/1",
        [{ ...broken, manga: { images: ["img[", " "] } }],
        [],
        [],
      ),
    ).toBeNull()
  })
})
