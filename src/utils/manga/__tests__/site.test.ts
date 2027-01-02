// @vitest-environment jsdom
import type { SiteRule } from "@/types/config/site-rules"
import { describe, expect, it } from "vitest"
import { version } from "@/../package.json"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_SITE_RULES } from "@/utils/site-rules/built-in"
import rawBuiltInRules from "@/utils/site-rules/built-in/rules.json"
import { parseRemoteSiteRule } from "@/utils/site-rules/remote/document"
import { urlMatchesRule } from "@/utils/site-rules/resolve"
import { MANGA_CANVAS_MATCHES, mangaCanvasMatchPatterns } from "../canvas-sites"
import { getMangaSite, resolveMangaSite } from "../site"

const RAW_RULES = rawBuiltInRules as unknown as Array<Record<string, unknown>>
const MANGA_RULES = RAW_RULES.filter((rule) => "manga" in rule)
const MANGA_SITE_RULES = BUILT_IN_SITE_RULES.filter((rule) => rule.manga)

function patternsOf(rule: Pick<SiteRule, "matches">): string[] {
  return Array.isArray(rule.matches) ? rule.matches : [rule.matches]
}

/** What a site shows in a page's place to a reader who has seen too much of it. */
const LIMIT_SIGNS = [
  ["e-hentai.org", "https://ehgt.org/g/509.gif"],
  ["exhentai.org", "https://exhentai.org/img/509.gif"],
] as const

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
      const { images, rightToLeft, holder, curtain, nextPage } = siteRule.manga!
      for (const selector of [...images, rightToLeft, holder, curtain, nextPage]) {
        if (selector === undefined) continue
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
  ["https://ac.qq.com/ComicView/index/id/1/cid/1", "https://ac.qq.com/Comic/comicInfo/id/1"],
  [
    "https://manhua.zaimanhua.com/view/some-work/1/2",
    "https://manhua.zaimanhua.com/details/some-work",
  ],
  ["https://www.zaimanhua.com/view/some-work/1/2", "https://www.zaimanhua.com/info/some-work.html"],
  [
    "https://www.2026copy.com/comic/some-work/chapter/some-chapter",
    "https://www.2026copy.com/comic/some-work",
  ],
  // These answer without the `www.` too, and don't send the reader on.
  ["https://zaimanhua.com/view/some-work/1/2", "https://zaimanhua.com/info/some-work.html"],
  [
    "https://2026copy.com/comic/some-work/chapter/some-chapter",
    "https://2026copy.com/comic/some-work",
  ],
  ["https://manhuaren.com/m1/", "https://manhuaren.com/"],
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

// Readers as these sites build them, and what lies around the pages. `data-page` marks the pages.
describe("the pages in a reader", () => {
  const LAZY_SVG = "data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%3E%3C/svg%3E"
  it.each([
    {
      site: "hentairox.com",
      chapter: "https://hentairox.com/g/1/2/",
      reader: `<main id="readerApp"><div id="readerAnchor" class="reader_img">
        <img id="readerImg" data-page src="https://m1.example/2.webp"></div></main>`,
      elsewhere: {
        url: "https://hentairox.com/gallery/1/",
        html: `<div class="container"><a href="/g/1/1/"><img class="image" src="/cover.jpg"></a></div>`,
      },
    },
    {
      site: "rawdex.net",
      chapter: "https://rawdex.net/manga/some-series/2/",
      reader: `<div class="rdx-ad-slot"><img src="/advert.gif"></div>
        <div class="rdx-reader-mode-content--list"><div class="rdx-longstrip-pages">
        <figure class="rdx-reader-page"><img class="wp-manga-chapter-img" data-page src="/1.webp"></figure>
        <figure class="rdx-reader-page"><img class="wp-manga-chapter-img" data-page src="/2.webp" loading="lazy"></figure>
        </div></div>`,
      elsewhere: {
        url: "https://rawdex.net/manga/some-series/",
        html: `<a href="/manga/some-series/"><img class="wp-post-image" src="/cover.jpg"></a>`,
      },
    },
    {
      site: "topcomicporno.com",
      chapter: "https://topcomicporno.com/manga/some-series/capitulo-2/",
      reader: `<div class="mq-reader-pages">
        <figure class="mq-reader-page"><img class="wp-manga-chapter-img" data-page src="/1.webp"></figure>
        <figure class="mq-reader-page"><img class="wp-manga-chapter-img" data-page src="http://topcomicporno.com/2.webp"></figure>
        </div>`,
      elsewhere: {
        url: "https://topcomicporno.com/manga/some-series/",
        html: `<a href="/manga/some-series/"><img class="wp-post-image" src="/cover.jpg"></a>`,
      },
    },
    {
      site: "asurascanz.com",
      chapter: "https://asurascanz.com/some-series-chapter-4/",
      reader: `<div id="readerarea"><p><img data-page src="/1.jpg"><img class="lazyload" src="${LAZY_SVG}"></p></div>
        <div class="listupd"><a href="/manga/other/"><img class="ts-post-image" src="/cover.jpg"></a></div>`,
      elsewhere: {
        url: "https://asurascanz.com/manga/some-series/",
        html: `<div class="listupd"><a href="/manga/other/"><img class="ts-post-image" src="/cover.jpg"></a></div>`,
      },
    },
    {
      site: "18mh.net",
      chapter: "https://18mh.net/comic/chapter/1/5",
      reader: `<section class="jm-rd-pages">
        <div class="jm-rd-frame"><img data-page src="blob:https://18mh.net/1"></div>
        <div class="jm-rd-frame"><img src="/static/frontend/images/loading.svg"></div></section>
        <div class="apd"><a href="/advert"><img class="apd__girl-pc" src="/advert.jpg"></a></div>`,
      elsewhere: {
        url: "https://18mh.net/comic/detail/1",
        html: `<a href="/comic/chapter/1/5"><img src="/cover.jpg"></a>`,
      },
    },
    {
      site: "www.wmanhua.com",
      chapter: "https://www.wmanhua.com/chapter/1-2.html",
      reader: `<div id="comicPages"><div class="comic-ad-banner"><a href="/advert"><img src="/advert.png"></a></div>
        <div class="page-img"><img class="chapter-image" data-page src="/1.webp"></div>
        <div class="page-img is-loading"><img class="chapter-image" src="/resource/image/loading.svg"></div></div>`,
      elsewhere: {
        url: "https://www.wmanhua.com/comic/1.html",
        html: `<a href="/chapter/1-2.html"><img src="/cover.jpg"></a>`,
      },
    },
    {
      site: "ac.qq.com",
      chapter: "https://ac.qq.com/ComicView/index/id/1/cid/1",
      reader: `<ul id="comicContain">
        <li class="main_ad_top"><a href="/advert"><img id="adTop" src="/advert.png"></a></li>
        <li><div class="comic-text"></div><img class="loaded" data-page src="/1.jpg/0"></li>
        <li><div class="comic-text"></div><img src="//gtimgcdn.ac.qq.com/media/images/pixel.gif"></li></ul>`,
      elsewhere: {
        url: "https://ac.qq.com/Comic/comicInfo/id/1",
        html: `<div class="works-cover"><a href="/ComicView/index/id/1/cid/1"><img src="/cover.jpg"></a></div>`,
      },
    },
    {
      site: "ac.qq.com, with two pages side by side",
      chapter: "https://ac.qq.com/ComicView/index/id/1/cid/1",
      reader: `<ul id="comicContainCross"><li class="active">
        <div class="half"><div class="pic-with-roast left-img"><img data-page src="/1.jpg/0">
        <div class="own-roast"><img src="/portrait.jpg"></div></div></div>
        <div class="half"><div class="pic-with-roast right-img"><img data-page src="/2.jpg/0"></div></div></li>
        <li><div class="all"><div class="pic-with-roast all-img"><img data-page src="/3.jpg/0"></div></div></li></ul>`,
      elsewhere: {
        url: "https://ac.qq.com/Comic/all",
        html: `<a href="/Comic/comicInfo/id/1"><img src="/cover.jpg"></a>`,
      },
    },
    ...["e-hentai.org", "exhentai.org"].map((site) => ({
      site,
      chapter: `https://${site}/s/0123456789/1-2`,
      reader: `<div id="i1" class="sni"><div id="i2"><div class="sn">
        <a id="prev" href="https://${site}/s/9876543210/1-1"><img src="https://ehgt.org/g/p.png"></a>
        <a id="next" href="https://${site}/s/0a1b2c3d4e/1-3"><img src="https://ehgt.org/g/n.png"></a></div></div>
        <div id="i3"><a href="https://${site}/s/0a1b2c3d4e/1-3"><img id="img" data-page src="/h/1/2.webp"></a></div></div>`,
      elsewhere: {
        url: `https://${site}/g/1/0123456789/`,
        html: `<div id="gdt"><a href="https://${site}/s/9876543210/1-1"><img src="https://ehgt.org/1.webp"></a></div>`,
      },
    })),
    ...LIMIT_SIGNS.map(([site, sign]) => ({
      site: `${site}, once the reader has seen too much of it`,
      chapter: `https://${site}/s/0123456789/1-2`,
      reader: `<div id="i3"><img data-page id="img" src="/h/1/2.webp"></div>`,
      elsewhere: {
        url: `https://${site}/s/0123456789/1-2`,
        html: `<div id="i3"><img id="img" src="${sign}"></div>`,
      },
    })),
    {
      site: "www.ctccomic.com",
      chapter: "https://www.ctccomic.com/comic/2",
      reader: `<a id="logo" href="/"><img src="/images/logo.png"></a>
        <div id="cc-comicbody"><a href="/comic/3"><img data-page src="/comics/2.png" id="cc-comic"></a></div>
        <nav class="cc-nav"><a class="cc-prev" href="/comic/1"><img src="/images/prev.png"></a>
        <a class="cc-next" href="/comic/3"><img src="/images/next.png"></a></nav>`,
      elsewhere: {
        url: "https://www.ctccomic.com/comic/archive",
        html: `<div class="cc-storyline-thumb"><a href="/comic/1"><img src="/comicsthumbs/1.png"></a></div>`,
      },
    },
    {
      site: "comickz.co.uk",
      chapter: "https://comickz.co.uk/comic/some-work/abc-chapter-1-en",
      reader: `<div class="overflow-auto select-none"><img class="chapter" data-page src="/1.webp"></div>
        <div class="overflow-auto select-none"><img class="chapter" data-page src="/2.webp"></div>
        <a href="/advert"><img src="/images/ads/advert.png"></a>`,
      elsewhere: {
        url: "https://comickz.co.uk/comic/some-work",
        html: `<a href="/comic/some-work/cover"><img class="select-none" src="/cover.webp"></a>`,
      },
    },
    {
      site: "comickz.co.uk, with one page at a time",
      chapter: "https://comickz.co.uk/comic/some-work/abc-chapter-1-en",
      reader: `<div class="images-reader-container"><div class="min-h-screen" id="scrollTo">
        <div class="!invisible absolute top-0 h-0"><div class="overflow-auto select-none">
        <div class="m-auto flex justify-center relative"><img class="object-fill" src="/1.webp"></div></div></div>
        <div class=""><div class="overflow-auto select-none">
        <div class="m-auto flex justify-center relative"><img class="object-fill" data-page src="/2.webp"></div></div></div>
        </div></div>`,
      elsewhere: {
        url: "https://comickz.co.uk/home",
        html: `<div class="overflow-auto"><div class="relative"><img src="/cover.webp"></div></div>`,
      },
    },
    {
      site: "www.manhuaren.com",
      chapter: "https://www.manhuaren.com/m1/",
      reader: `<div class="view-main-1 readForm" id="cp_img"><img class="lazy" data-page src="/1_2437.jpg"></div>
        <div class="guide"><img src="/images/mobile/guide-2.png"></div>
        <div id="tc-cover-wrap"><div class="cover-img-con"><img class="mask-img" src="/dm5_win_1.jpg"></div></div>`,
      elsewhere: {
        url: "https://www.manhuaren.com/manhua-some-work/",
        html: `<div class="detail-main"><img class="detail-main-cover" src="/cover.jpg"></div>`,
      },
    },
    {
      site: "www.manhuaren.com, between two pages",
      chapter: "https://www.manhuaren.com/m1/",
      reader: `<div class="readForm" id="cp_img"><img src="/images/m/mshowmanga/page_default_img.png">
        <img class="lazy" data-page src="/2_8841.jpg"></div>`,
      elsewhere: {
        url: "https://www.manhuaren.com/m1-end/",
        html: `<div class="view-end"><img src="/cover.jpg"></div>`,
      },
    },
    {
      site: "www.manhuagui.com",
      chapter: "https://www.manhuagui.com/comic/1/2.html",
      reader: `<div class="gg_N"><img src="/advert.jpg"></div>
        <table><tbody><tr><td id="tbBox"><div id="mangaBox">
        <img id="mangaFile" class="mangaFile" data-tag="mangaFile" data-page src="/0001.jpg.webp"></div>
        <div id="imgLoading"><img src="/images/loading.gif"></div></td></tr></tbody></table>`,
      elsewhere: {
        url: "https://www.manhuagui.com/comic/1/",
        html: `<p class="hcover"><img src="/cover.jpg"></p>`,
      },
    },
    {
      site: "www.manhuagui.com, a page under the other",
      chapter: "https://www.manhuagui.com/comic/1/2.html",
      reader: `<table><tbody><tr><td id="tbBox"><div id="mangaMoreBox">
        <img data-tag="mangaFile" data-page src="/0001.jpg.webp"><p class="img_info">(1/17)</p>
        <img data-tag="mangaFile" data-page src="/0002.jpg.webp"><p class="img_info">(2/17)</p></div>
        <div class="loading-box" id="loading"><img src="/images/sloading.gif"></div></td></tr></tbody></table>`,
      elsewhere: {
        url: "https://www.manhuagui.com/list/japan/",
        html: `<a class="bcover" href="/comic/1/"><img src="/cover.jpg"></a>`,
      },
    },
    {
      site: "m.manhuagui.com",
      chapter: "https://m.manhuagui.com/comic/1/2.html",
      reader: `<div class="manga-box" id="manga"><div class="manga-loading" id="loading"></div>
        <img data-page src="/0001.jpg.webp"></div><div class="sitemaji_banner"><img src="/advert.jpg"></div>`,
      elsewhere: {
        url: "https://m.manhuagui.com/comic/1/",
        html: `<div class="cont-list"><div class="thumb"><img src="/cover.jpg"></div></div>`,
      },
    },
    {
      site: "manhua.zaimanhua.com",
      chapter: "https://manhua.zaimanhua.com/view/some-work/1/2",
      reader: `<div class="user_bar"><img src="/avatar.png"></div>
        <div class="comic_wraCon autoHeight"><div class="scrollbar-demo-item"><img data-page src="/01.jpg"></div></div>
        <div class="hotrmbox"><a href="/details/3"><img src="/cover.jpg"></a></div>`,
      elsewhere: {
        url: "https://manhua.zaimanhua.com/details/1",
        html: `<div class="anim_intro_ptext"><a href="/view/some-work/1/2"><img src="/cover.jpg"></a></div>`,
      },
    },
    {
      site: "www.2026copy.com",
      chapter: "https://www.2026copy.com/comic/some-work/chapter/some-chapter",
      reader: `<ul class="comicContent-list comic-size-1"><li><img class="lazyloaded" data-page src="/1.jpg.c1500x.jpg"></li>
        <li><img class="lazyload" src="https://s3.example/static/websitefree/jpg/loading.jpg"></li></ul>
        <div class="comicContainerAds"><a href="/advert"><img src="/advert.jpg"></a></div>`,
      elsewhere: {
        url: "https://www.2026copy.com/comic/some-work",
        html: `<div class="comicParticulars-left-img"><img class="lazyloaded" src="/cover.jpg"></div>`,
      },
    },
    {
      site: "page.kakao.com, an episode to scroll through",
      chapter: "https://page.kakao.com/content/1/viewer/2/",
      reader: `<div class="w-full"><div class="relative w-full"><div class="image-container"><canvas role="img" data-page></canvas></div></div>
        <div class="relative w-full"><div class="image-container"><canvas role="img" class="invisible" data-page></canvas></div></div></div>
        <a href="/content/3/"><div class="image-container"><img alt="작품 썸네일" src="/cover.jpg"></div></a>`,
      elsewhere: {
        url: "https://page.kakao.com/content/1/",
        html: `<a href="/content/1/viewer/2/"><div class="image-container"><img alt="썸네일" src="/cover.jpg"></div></a>`,
      },
    },
    {
      site: "page.kakao.com, a volume to leaf through",
      chapter: "https://page.kakao.com/content/1/viewer/2/",
      reader: `<div class="swiper swiper-rtl" id="viewer-slide-swiper" dir="rtl"><div class="swiper-wrapper">
        <div class="swiper-slide"><div class="image-container"><canvas role="img" data-page></canvas></div></div>
        <div class="swiper-slide"><div class="image-container"><canvas role="img" data-page></canvas></div></div></div></div>`,
      elsewhere: {
        url: "https://page.kakao.com/menu/10010/",
        html: `<a href="/content/1/"><div class="image-container"><img alt="" src="/cover.jpg"></div></a>`,
      },
    },
  ])("$site: finds its pages and nothing else", ({ chapter, reader, elsewhere }) => {
    const pagesAt = (url: string, html: string) => {
      const site = resolveMangaSite(url, BUILT_IN_SITE_RULES, [], [])
      document.body.innerHTML = html
      if (!site) return []
      return [...document.querySelectorAll<HTMLImageElement>(site.imageSelector)].filter(
        ({ src }) => !site.ignoreSources.some((source) => src.includes(source)),
      )
    }
    const pages = pagesAt(chapter, reader)
    expect(pages.length).toBeGreaterThan(0)
    expect(pages).toEqual([...document.querySelectorAll("[data-page]")])
    expect(pagesAt(elsewhere.url, elsewhere.html)).toEqual([])
  })

  // Its works and its lists have the same kind of address.
  it("myreadingmanga.info: finds a work's pages, not those of the posts in a list", () => {
    const post = `<div class="entry-content"><a href="/advert"><img src="/advert.jpg"></a>
      <img class="img-myreadingmanga" src="https://i6.myreadingmanga.info/1.jpg"></div>
      <a class="yarpp-thumbnail" href="/other/"><img class="wp-post-image" src="/cover.jpg"></a>`
    const { imageSelector } = resolveMangaSite(
      "https://myreadingmanga.info/some-work/",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )!
    const pagesIn = (bodyClass: string) => {
      document.body.className = bodyClass
      document.body.innerHTML = post
      return [...document.querySelectorAll<HTMLImageElement>(imageSelector)].map(({ src }) => src)
    }
    expect(pagesIn("single single-post")).toEqual(["https://i6.myreadingmanga.info/1.jpg"])
    expect(pagesIn("archive category")).toEqual([])
    document.body.className = ""
  })
})

// With two pages side by side, the site has a Japanese work's last pages first in the document. Its
// list of pages tells, by the spreads it leads to. The class `is-japan` doesn't: the site sets it
// where a work has no comments.
it.each([
  { work: "from right to left", bodyClass: "view cross-page", spreads: [2, 1, 0], expected: true },
  {
    work: "from left to right, without comments",
    bodyClass: "view cross-page is-japan",
    spreads: [0, 1, 2],
    expected: false,
  },
  { work: "on one spread", bodyClass: "view cross-page", spreads: [0], expected: false },
])("ac.qq.com: knows how a work is read, $work", ({ bodyClass, spreads, expected }) => {
  const { rightToLeft } = resolveMangaSite(
    "https://ac.qq.com/ComicView/index/id/1/cid/1",
    BUILT_IN_SITE_RULES,
    [],
    [],
  )!
  const entries = spreads.map(
    (spread, index) =>
      `<li><a href="javascript:void(0)" onclick=goPage(${spread});return false;>${index + 1}</a></li>`,
  )
  document.body.className = bodyClass
  document.body.innerHTML = `<ul id="toolPageList">${entries.join("")}</ul>`
  expect(document.querySelector(rightToLeft!) !== null).toBe(expected)
  document.body.className = ""
  document.body.replaceChildren()
})

it.each([
  ...["e-hentai.org", "exhentai.org"].map((site) => ({
    page: `https://${site}/s/0123456789/1-2`,
    links: `<a id="prev" href="/s/9876543210/1-1"></a><a id="next" href="/s/0a1b2c3d4e/1-3"></a>`,
    next: "/s/0a1b2c3d4e/1-3",
  })),
  {
    page: "https://www.ctccomic.com/comic/2",
    links: `<nav class="cc-nav"><a class="cc-prev" href="/comic/1"></a>
      <a class="cc-next" href="/comic/3"></a><a class="cc-last" href="/comic/9"></a></nav>`,
    next: "/comic/3",
  },
  {
    page: "https://www.yamibo.com/manga/view-chapter?id=1&page=2",
    links: `<ul class="pagination"><li class="prev"><a href="/manga/view-chapter?id=1&page=1"></a></li>
      <li class="next"><a href="/manga/view-chapter?id=1&page=3"></a></li></ul>
      <a id="btnNext" href="/manga/view-chapter?id=2"></a>`,
    next: "/manga/view-chapter?id=1&page=3",
  },
  // The last page of a chapter.
  {
    page: "https://www.yamibo.com/manga/view-chapter?id=1&page=9",
    links: `<ul class="pagination"><li class="next disabled"><span></span></li></ul>
      <a id="btnNext" href="/manga/view-chapter?id=2"></a>`,
    next: undefined,
  },
  // The site's works have the same row of links below them.
  {
    page: "https://www.yamibo.com/manga/list",
    links: `<ul class="pagination"><li class="next"><a href="/manga/list?page=2&per-page=50"></a></li></ul>`,
    next: undefined,
  },
])("knows where the reader links to the next page: $page", ({ page, links, next }) => {
  const site = resolveMangaSite(page, BUILT_IN_SITE_RULES, [], [])
  document.body.innerHTML = links
  expect(document.querySelector(site!.nextPage!)?.getAttribute("href")).toBe(next)
  document.body.replaceChildren()
})

// 1.72.3 and older skip these sites' own rule, for the `nextPage` in it: they have the sites only by
// the rule that covers many others.
it.each(LIMIT_SIGNS)("%s: 1.72.3 doesn't take its limit sign for a page either", (host, sign) => {
  const rules = RAW_RULES.flatMap((rule) => parseRemoteSiteRule(rule, "1.72.3") ?? [])
  const site = resolveMangaSite(`https://${host}/s/0123456789/1-2`, rules, [], [])!
  expect(site.nextPage).toBeNull()
  expect(site.ignoreSources.filter((source) => sign.includes(source))).not.toEqual([])
})

it("www.ctccomic.com: 1.72.3 has its pages by the rule that covers many others", () => {
  const rules = RAW_RULES.flatMap((rule) => parseRemoteSiteRule(rule, "1.72.3") ?? [])
  const site = resolveMangaSite("https://www.ctccomic.com/comic/2", rules, [], [])!
  document.body.innerHTML = `<img id="cc-comic" src="/comics/2.png">`
  expect(site.ruleIds).toEqual(["manga-v-comic"])
  expect(document.querySelectorAll(site.imageSelector)).toHaveLength(1)
  document.body.replaceChildren()
})

// The desktop and the mobile reader moved off seiga.nicovideo.jp, which sends its readers on.
it.each(["https://manga.nicovideo.jp/watch/mg353245", "https://sp.manga.nicovideo.jp/watch/mg1"])(
  "is a canvas site where Nico Nico Manga is now: %s",
  (page) => {
    expect(resolveMangaSite(page, BUILT_IN_SITE_RULES, [], [])?.canvas).toBe(true)
  },
)

// Renta!'s readers count what is around their pages, and take the last of it for their own. With a
// translation in there, one skips pages and stops turning, and the other never lets go of a canvas.
it.each([
  {
    reader: "spreads",
    around: "viewWrap",
    html: `<div class="pageWrap" id="center"><div class="imgWrap">
      <canvas class="canvas"></canvas><canvas class="canvas"></canvas></div><div></div></div>`,
  },
  {
    reader: "a strip",
    around: "viewer",
    html: `<div id="mainSlider"><div class="pageWrap"><canvas class="canvas"></canvas></div></div>`,
  },
])("keeps translations out of what Renta! counts, in $reader", ({ around, html }) => {
  document.body.innerHTML = `<div id="viewer"><div id="viewWrap">${html}</div></div>`
  const { imageSelector, holder } = resolveMangaSite(
    "https://renta.papy.co.jp/read/?ser=2031024",
    BUILT_IN_SITE_RULES,
    [],
    [],
  )!
  for (const page of document.querySelectorAll("canvas")) {
    expect(page.matches(imageSelector)).toBe(true)
    expect(page.closest(holder!)?.id).toBe(around)
  }
  document.body.replaceChildren()
})

describe("resolveMangaSite", () => {
  const reader: SiteRule = {
    id: "manga-reader",
    matches: ["reader.example/chapter/*"],
    manga: {
      images: [".page img"],
      ignoreSources: ["loading.gif"],
      rightToLeft: "body.rtl",
      holder: ".row",
      pageList: "api.example/pages/",
    },
  }
  const readerCanvas: SiteRule = {
    id: "manga-reader-canvas",
    matches: ["reader.example/*"],
    manga: {
      images: ["canvas.page"],
      canvas: true,
      rightToLeft: ".horizontal",
      holder: "#reader",
      curtain: ".curtain",
      nextPage: "a.next",
    },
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
      holder: ".row,#reader",
      curtain: ".curtain",
      nextPage: "a.next",
      pageList: "api.example/pages/",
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

describe("getMangaSite", () => {
  it("finds no manga site while simple mode has manga translation off", () => {
    const url = "https://shonenjumpplus.com/episode/1"
    const manga = { ...DEFAULT_CONFIG.manga, enabled: false }
    expect(getMangaSite(DEFAULT_CONFIG, url)).not.toBeNull()
    expect(getMangaSite({ ...DEFAULT_CONFIG, manga }, url)).toBeNull()
  })
})
