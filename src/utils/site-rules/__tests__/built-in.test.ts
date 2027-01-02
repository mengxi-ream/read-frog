// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { validateUserRulesDocument } from "@/entrypoints/options/pages/advanced/site-rules/validate-user-rules"
import { siteRuleSchema } from "@/types/config/site-rules"
import {
  BLOCK_CONTENT_CLASS,
  CONTENT_WRAPPER_CLASS,
  INLINE_CONTENT_CLASS,
  SPINNER_CLASS,
  TRANSLATION_ERROR_CONTAINER_CLASS,
  TRANSLATION_ONLY_ATTRIBUTE,
} from "@/utils/constants/dom-labels"
import {
  STATE_MESSAGE_CLASS,
  SUBTITLES_VIEW_CLASS,
  TRANSLATE_BUTTON_CLASS,
  YOUTUBE_NATIVE_SUBTITLES_CLASS,
} from "@/utils/constants/subtitles"
import { normalizeUrlPattern } from "@/utils/url-pattern"
import { BUILT_IN_SITE_RULES, toBundledSiteRule } from "../built-in"
import rawBuiltInRules from "../built-in/rules.json"
import { parseRemoteSiteRule, remoteSiteRuleSchema } from "../remote/document"
import { resolveSiteRule } from "../resolve"

const RAW_BUILT_IN_SITE_RULES = rawBuiltInRules as unknown as Array<Record<string, unknown>>
const FORCE_SELECTOR_SUFFIXES = ["", ".add", ".remove"] as const
const LEGACY_FORCE_SELECTOR_KEYS = [
  "forceBlockSelectors",
  "forceBlockSelectors.add",
  "forceBlockSelectors.remove",
  "forceInlineSelectors",
  "forceInlineSelectors.add",
  "forceInlineSelectors.remove",
] as const

function rawSelectorList(rule: Record<string, unknown>, key: string): string[] {
  const value = rule[key]
  return Array.isArray(value) ? value : []
}

function selectorFamilyStats(baseKey: string): { rules: number; selectorStrings: number } {
  const keys = FORCE_SELECTOR_SUFFIXES.map((suffix) => `${baseKey}${suffix}`)
  const matchingRules = RAW_BUILT_IN_SITE_RULES.filter((rule) =>
    keys.some((key) => Object.hasOwn(rule, key)),
  )

  return {
    rules: matchingRules.length,
    selectorStrings: matchingRules.reduce(
      (total, rule) =>
        total + keys.reduce((ruleTotal, key) => ruleTotal + rawSelectorList(rule, key).length, 0),
      0,
    ),
  }
}

function allSelectors(rule: (typeof BUILT_IN_SITE_RULES)[number]): string[] {
  return [
    ...(rule.excludeSelectors ?? []),
    ...(rule["excludeSelectors.add"] ?? []),
    ...(rule["excludeSelectors.remove"] ?? []),
    ...(rule.includeSelectors ?? []),
    ...(rule["includeSelectors.add"] ?? []),
    ...(rule["includeSelectors.remove"] ?? []),
    ...(rule.forceBlockNodeSelectors ?? []),
    ...(rule["forceBlockNodeSelectors.add"] ?? []),
    ...(rule["forceBlockNodeSelectors.remove"] ?? []),
    ...(rule.forceBlockStyleSelectors ?? []),
    ...(rule["forceBlockStyleSelectors.add"] ?? []),
    ...(rule["forceBlockStyleSelectors.remove"] ?? []),
    ...(rule.forceInlineNodeSelectors ?? []),
    ...(rule["forceInlineNodeSelectors.add"] ?? []),
    ...(rule["forceInlineNodeSelectors.remove"] ?? []),
    ...(rule.forceInlineStyleSelectors ?? []),
    ...(rule["forceInlineStyleSelectors.add"] ?? []),
    ...(rule["forceInlineStyleSelectors.remove"] ?? []),
    ...(rule.preserveTextSelectors ?? []),
    ...(rule["preserveTextSelectors.add"] ?? []),
    ...(rule["preserveTextSelectors.remove"] ?? []),
    ...(rule.atomSelectors ?? []),
    ...(rule["atomSelectors.add"] ?? []),
    ...(rule["atomSelectors.remove"] ?? []),
    ...(rule.walkHiddenSelectors ?? []),
    ...(rule["walkHiddenSelectors.add"] ?? []),
    ...(rule["walkHiddenSelectors.remove"] ?? []),
  ]
}

describe("built-in site rules", () => {
  it.each([
    "https://browse.library.kiwix.org/viewer",
    "https://en.browse.library.kiwix.org/content/article",
    "https://latentk.com/insight/progressive-git/",
    "https://www.w3schools.com/html/html_iframe.asp",
    "https://example.com/article",
    "https://latentk.com/insight/unrelated/",
    "https://www.w3schools.com/html/html_intro.asp",
  ])("keeps iframe runtime opt-in on %s", (url) => {
    expect(resolveSiteRule(url, BUILT_IN_SITE_RULES, [], []).injectIntoIframes).toBeNull()
  })

  it.each([
    ["https://arxiv.org/html/2609.32423", true],
    ["https://browse.arxiv.org/html/2310.06825", true],
    ["https://ar5iv.labs.arxiv.org/html/2310.06825", true],
    ["https://arxiv.org/abs/2609.32423", null],
    ["https://example.com/article", null],
  ])("resolves LaTeXML text box reflow on %s to %s", (url, expected) => {
    expect(resolveSiteRule(url, BUILT_IN_SITE_RULES, [], []).reflowLatexmlTextBoxes).toBe(expected)
  })

  it("resolves the inline atom defaults on any URL and folds them into preserve-text", () => {
    const resolved = resolveSiteRule("https://example.com/article", BUILT_IN_SITE_RULES, [], [])
    const atomSelectors = resolved.atomSelector?.split(",") ?? []
    expect(atomSelectors).toEqual(
      expect.arrayContaining(["span.katex", "mjx-container", ".ltx_Math"]),
    )
    // Atoms must stop the walk exactly like preserve-text elements.
    const preserveTextSelectors = resolved.preserveTextSelector?.split(",") ?? []
    expect(preserveTextSelectors).toEqual(expect.arrayContaining(atomSelectors))
  })

  it("all rules pass the schema", () => {
    for (const rule of BUILT_IN_SITE_RULES) {
      const result = siteRuleSchema.safeParse(rule)
      if (!result.success) {
        console.error(`Rule "${rule.id}" failed schema validation:`, result.error.issues)
      }
      expect(result.success).toBe(true)
    }
  })

  it("rule ids are unique", () => {
    const ids = BUILT_IN_SITE_RULES.map((rule) => rule.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  // siteRuleSchema is deliberately non-strict (unknown keys are stripped so a
  // stored config never fails to parse), which means a typo'd delta key in a
  // built-in rule — e.g. "dontWalkButTranslateTags.removee" — would pass the
  // schema sweep above and silently no-op at resolve time. Catch it here.
  // `minExtensionVersion` is the one key beyond the schema (see the remote one).
  it("ships no keys outside the canonical schema", () => {
    const knownKeys = new Set(Object.keys(remoteSiteRuleSchema.shape))
    const unknown = RAW_BUILT_IN_SITE_RULES.flatMap((rule) =>
      Object.keys(rule)
        .filter((key) => !knownKeys.has(key))
        .map((key) => `${String(rule.id)}: ${key}`),
    )
    expect(unknown).toEqual([])
  })

  // This file is also what installed extensions download. A rule this build
  // would refuse there (unknown key, CSS that loads something) would silently
  // fall back to its bundled copy on every install.
  it("every rule is accepted as a remote rule by this build", () => {
    const refused = RAW_BUILT_IN_SITE_RULES.filter(
      (rule) => parseRemoteSiteRule(rule, "999.0.0") === null,
    ).map((rule) => String(rule.id))
    expect(refused).toEqual([])
  })

  // The options page copies a built-in rule as JSON, and the user rules editor
  // refuses keys it does not know, so the bundled rules drop the version gate
  // that only the published copy uses, as the remote parse does.
  it("drops minExtensionVersion from bundled rules, so a copied rule pastes into user rules", () => {
    const published = {
      id: "needs-new-code",
      matches: "example.com",
      excludeSelectors: [".chrome"],
      minExtensionVersion: "1.59.0",
    }
    expect(validateUserRulesDocument(JSON.stringify([published]))).toMatchObject({
      ok: false,
      kind: "schema",
    })

    const bundled = toBundledSiteRule(published)

    expect(bundled).toEqual({
      id: "needs-new-code",
      matches: "example.com",
      excludeSelectors: [".chrome"],
    })
    expect(bundled).toEqual(parseRemoteSiteRule(published, "1.59.0"))
    expect(validateUserRulesDocument(JSON.stringify([bundled]))).toEqual({
      ok: true,
      rules: [bundled],
    })
    expect(BUILT_IN_SITE_RULES.filter((rule) => "minExtensionVersion" in rule)).toEqual([])
  })

  it("does not ship legacy force selector keys", () => {
    const legacyOccurrences = RAW_BUILT_IN_SITE_RULES.flatMap((rule) =>
      LEGACY_FORCE_SELECTOR_KEYS.filter((key) => Object.hasOwn(rule, key)).map(
        (key) => `${String(rule.id)}: ${key}`,
      ),
    )

    expect(legacyOccurrences).toEqual([])
  })

  it("ships the migrated force selector families with complete coverage", () => {
    expect({
      forceBlockNodeSelectors: selectorFamilyStats("forceBlockNodeSelectors"),
      forceBlockStyleSelectors: selectorFamilyStats("forceBlockStyleSelectors"),
      forceInlineStyleSelectors: selectorFamilyStats("forceInlineStyleSelectors"),
      forceInlineNodeSelectors: selectorFamilyStats("forceInlineNodeSelectors"),
    }).toEqual({
      // +1 selector each: the linkedin rule forces `.update-components-actor__meta-link`
      // (an inline <a> wrapping name + degree + headline) to a block node, so the post
      // actor block stops collapsing into one 16px paragraph. See the dedicated test below.
      // zendesk's one selector is node-only, so the style family stays one rule behind.
      forceBlockNodeSelectors: { rules: 49, selectorStrings: 77 },
      forceBlockStyleSelectors: { rules: 48, selectorStrings: 76 },
      forceInlineStyleSelectors: { rules: 26, selectorStrings: 45 },
      // The arxiv and ar5iv rules keep a table header broken over lines in one paragraph,
      // and the gimp rule the product name in the front page banner.
      forceInlineNodeSelectors: { rules: 3, selectorStrings: 3 },
    })
  })

  it("duplicates every migrated force-block selector into node and style channels", () => {
    for (const rule of RAW_BUILT_IN_SITE_RULES) {
      // Never migrated: the style half would put the translation of a one-line
      // message on a line of its own.
      if (rule.id === "zendesk") continue
      for (const suffix of FORCE_SELECTOR_SUFFIXES) {
        const nodeKey = `forceBlockNodeSelectors${suffix}`
        const styleKey = `forceBlockStyleSelectors${suffix}`
        expect(Object.hasOwn(rule, nodeKey)).toBe(Object.hasOwn(rule, styleKey))
        expect(rawSelectorList(rule, nodeKey)).toEqual(rawSelectorList(rule, styleKey))
      }
    }
  })

  it("preserves representative base and add force-block deltas", () => {
    const cases = [
      { id: "readfrog-github", suffix: "", selectors: ["task-lists"] },
      { id: "stackoverflow", suffix: ".add", selectors: ["span.comment-copy"] },
    ] as const

    for (const { id, suffix, selectors } of cases) {
      const rule = RAW_BUILT_IN_SITE_RULES.find((candidate) => candidate.id === id)
      expect(rule).toBeDefined()
      expect(rawSelectorList(rule!, `forceBlockNodeSelectors${suffix}`)).toEqual(selectors)
      expect(rawSelectorList(rule!, `forceBlockStyleSelectors${suffix}`)).toEqual(selectors)
    }
  })

  it("does not restore ineffective button removals in either block channel", () => {
    for (const id of ["cnbc", "bsky.app"]) {
      const rule = RAW_BUILT_IN_SITE_RULES.find((candidate) => candidate.id === id)
      expect(rule).toBeDefined()
      expect(rule).not.toHaveProperty("forceBlockNodeSelectors.remove")
      expect(rule).not.toHaveProperty("forceBlockStyleSelectors.remove")
    }
  })

  it("keeps migrated inline selectors style-only", () => {
    const wikipedia = BUILT_IN_SITE_RULES.find((rule) => rule.id === "wikipedia")
    expect(wikipedia?.forceInlineStyleSelectors).toEqual([
      ".chemf",
      ".mwe-math-element",
      "[role=math]",
      ".nowrap",
    ])
    expect(wikipedia?.forceInlineNodeSelectors).toBeUndefined()

    const steam = BUILT_IN_SITE_RULES.find((rule) => rule.id === "steampoweredApp")
    expect(steam?.includeSelectors).toBeUndefined()
    expect(steam?.forceInlineStyleSelectors).toEqual([".pulldown"])
    expect(steam?.forceInlineNodeSelectors).toBeUndefined()
  })

  it("every URL pattern normalizes", () => {
    const unsupported: string[] = []
    for (const rule of BUILT_IN_SITE_RULES) {
      const patterns = [
        ...(Array.isArray(rule.matches) ? rule.matches : [rule.matches]),
        ...(rule.excludeMatches ?? []),
      ]
      for (const pattern of patterns) {
        if (normalizeUrlPattern(pattern) === null) {
          unsupported.push(`${rule.id}: ${pattern}`)
        }
      }
    }
    expect(unsupported).toEqual([])
  })

  it("every selector parses", () => {
    const probe = document.createDocumentFragment()
    const invalid: string[] = []
    for (const rule of BUILT_IN_SITE_RULES) {
      for (const selector of allSelectors(rule)) {
        try {
          probe.querySelector(selector)
        } catch {
          invalid.push(`${rule.id}: ${selector}`)
        }
      }
    }
    expect(invalid).toEqual([])
  })

  // CNBC clamps card titles via an INLINE style (-webkit-line-clamp:3), which
  // only an !important declaration can override — without it the rule is a
  // no-op and the injected translation stays clipped.
  // See https://github.com/mengxi-ream/read-frog/issues/1918
  it("unclamps CNBC card titles with !important (issue #1918)", () => {
    const resolved = resolveSiteRule("https://www.cnbc.com/", BUILT_IN_SITE_RULES, [], [])
    expect(resolved.injectedCss).toContain("-webkit-line-clamp: unset !important")
    expect(resolved.injectedCss).toContain("max-height: unset !important")
  })

  // The truncation belongs to the page's own design, so it is lifted only while
  // our wrapper is inside the truncated element (issue #2483).
  it("lifts GitHub repo-list truncation only after translation", () => {
    const github = resolveSiteRule(
      "https://github.com/orgs/facebookresearch/repositories",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    expect(github.injectedCss).toContain(
      ".repos-list-description:has(.read-frog-translated-content-wrapper) [class*='prc-Truncate-Truncate'] {white-space: normal!important;overflow: visible!important;}",
    )
  })

  // X shows 5 lines of a quoted post. The clamp stays while there are only
  // spinners: the whole original can need more lines than its translation, so
  // the post would grow and then shrink. In bilingual mode, a post with blank
  // lines is translated in parts, and the first part to arrive has to show while
  // others still load. A translation-only swap leaves no wrapper, and marks the
  // post or a span in it.
  it("unclamps X web app quoted posts once the first translation or error shows", () => {
    const x = resolveSiteRule("https://x.com/paulg", BUILT_IN_SITE_RULES, [], [])
    const wrapper = (content: string) => `<span class="${CONTENT_WRAPPER_CLASS}">${content}</span>`
    const loading = wrapper(`<span class="${SPINNER_CLASS}"></span>`)
    const translated = wrapper(`<br><span class="${BLOCK_CONTENT_CLASS}">译文</span>`)
    const failed = wrapper(`<span class="${TRANSLATION_ERROR_CONTAINER_CLASS}"></span>`)
    const style = document.createElement("style")
    style.textContent = `.line-clamp-5 { -webkit-line-clamp: 5; } ${x.injectedCss}`
    const main = document.createElement("main")
    const post = (id: string, content: string, attributes = 'dir="auto"') =>
      `<div class="line-clamp-5 whitespace-pre-wrap" id="${id}" ${attributes}>${content}</div>`
    main.innerHTML = [
      post("original", "<span>Text</span>"),
      post("loading", `<span>Text${loading}</span>`),
      post("loadingInParts", `<span>One${loading}Two${loading}</span>`),
      post("loadingMarked", `One${loading}`, `dir="ltr" ${TRANSLATION_ONLY_ATTRIBUTE}`),
      post("bilingual", `<span>Text${translated}</span>`),
      post("partTranslated", `<span>One${translated}Two${loading}</span>`),
      post("failed", `<span>Text${failed}</span>`),
      post("partFailed", `<span>One${failed}Two${loading}</span>`),
      post("swappedInside", `<span dir="ltr" ${TRANSLATION_ONLY_ATTRIBUTE}>译文</span>`),
      post("swapped", "<span>译</span><a>文</a>", `dir="ltr" ${TRANSLATION_ONLY_ATTRIBUTE}`),
      post("replaced", wrapper("译文")),
    ].join("")
    document.head.append(style)
    document.body.append(main)

    try {
      const clamps = Object.fromEntries(
        [...main.children].map((element) => [
          element.id,
          window.getComputedStyle(element).getPropertyValue("-webkit-line-clamp"),
        ]),
      )
      expect(clamps).toEqual({
        original: "5",
        loading: "5",
        loadingInParts: "5",
        loadingMarked: "5",
        bilingual: "none",
        partTranslated: "none",
        failed: "none",
        partFailed: "none",
        swappedInside: "none",
        swapped: "none",
        replaced: "none",
      })
    } finally {
      main.remove()
      style.remove()
    }
  })

  // The headline sits on one nowrap line in a dark pill with a fixed 20px
  // height, so without both rules the translation is clipped out of sight.
  it("lets translated X link-card headlines wrap inside their pill", () => {
    const x = resolveSiteRule("https://x.com/nytimes", BUILT_IN_SITE_RULES, [], [])
    const style = document.createElement("style")
    style.textContent = `.headline { white-space: nowrap; } .pill { height: 20px; } ${x.injectedCss}`
    const card = document.createElement("div")
    card.dataset.testid = "card.layoutLarge.media"
    const pill = (id: string, content: string) =>
      `<div class="pill" id="${id}"><div dir="ltr" class="headline">${content}</div></div>`
    card.innerHTML = `<a role="link">${[
      pill("original", "<span>Headline</span>"),
      pill("bilingual", `<span>Headline<span class="${CONTENT_WRAPPER_CLASS}">标题</span></span>`),
      pill("swapped", `<span dir="ltr" ${TRANSLATION_ONLY_ATTRIBUTE}>标题</span>`),
    ].join("")}</a>`
    document.head.append(style)
    document.body.append(card)

    try {
      const layouts = Object.fromEntries(
        [...card.querySelectorAll(".pill")].map((element) => [
          element.id,
          [
            window.getComputedStyle(element.firstElementChild!).whiteSpace,
            window.getComputedStyle(element).height,
            window.getComputedStyle(element).minHeight,
          ],
        ]),
      )
      expect(layouts).toEqual({
        original: ["nowrap", "20px", "auto"],
        bilingual: ["normal", "auto", "20px"],
        swapped: ["normal", "auto", "20px"],
      })
    } finally {
      card.remove()
      style.remove()
    }
  })

  // The card clamps its title to 3 lines and its description to 2, which cuts
  // off what is added below the original. The clamp stays while the spinner
  // shows: the whole original can need more lines than its translation, so the
  // card would grow and then shrink. A translation-only swap leaves no wrapper
  // and replaces dir=auto, so it needs a selector of its own.
  it("unclamps X web app Article card text once its translation or error shows", () => {
    const x = resolveSiteRule("https://x.com/thedankoe", BUILT_IN_SITE_RULES, [], [])
    const style = document.createElement("style")
    style.textContent = `.line-clamp-3 { -webkit-line-clamp: 3; } ${x.injectedCss}`
    const fixture = document.createElement("div")
    fixture.className = "group/article-card"
    const wrapped = (content: string) =>
      `Title<span class="${CONTENT_WRAPPER_CLASS}">${content}</span>`
    fixture.innerHTML = `
      <div dir="auto" class="line-clamp-3" id="original">Title</div>
      <div dir="auto" class="line-clamp-3" id="loading">${wrapped(`<span class="${SPINNER_CLASS}"></span>`)}</div>
      <div dir="auto" class="line-clamp-3" id="bilingual">${wrapped(`<span class="${BLOCK_CONTENT_CLASS}">标题</span>`)}</div>
      <div dir="auto" class="line-clamp-3" id="failed">${wrapped(`<span class="${TRANSLATION_ERROR_CONTAINER_CLASS}"></span>`)}</div>
      <div dir="ltr" class="line-clamp-3" id="swapped" ${TRANSLATION_ONLY_ATTRIBUTE}>标题</div>
    `
    document.head.append(style)
    document.body.append(fixture)

    try {
      const clamps = Object.fromEntries(
        [...fixture.children].map((element) => [
          element.id,
          window.getComputedStyle(element).getPropertyValue("-webkit-line-clamp"),
        ]),
      )
      expect(clamps).toEqual({
        original: "3",
        loading: "3",
        bilingual: "none",
        failed: "none",
        swapped: "none",
      })
    } finally {
      fixture.remove()
      style.remove()
    }
  })

  // The web app cuts a link card's texts to 1 or 2 lines. The large card also
  // pins its headline over a picture of fixed height, in a 20px pill: the pill
  // has to grow, and the card with it, or the top of a long translation is cut
  // off on a phone. While the spinner shows, the card keeps X's layout.
  it("shows the whole translation on X web app link cards", () => {
    const x = resolveSiteRule("https://x.com/verge", BUILT_IN_SITE_RULES, [], [])
    const wrapped = (content: string) =>
      `Headline<span class="${CONTENT_WRAPPER_CLASS}">${content}</span>`
    const loading = wrapped(`<span class="${SPINNER_CLASS}"></span>`)
    const translated = wrapped(`<span class="${BLOCK_CONTENT_CLASS}">标题</span>`)
    const failed = wrapped(`<span class="${TRANSLATION_ERROR_CONTAINER_CLASS}"></span>`)
    const style = document.createElement("style")
    style.textContent = `
      .line-clamp-1 { -webkit-line-clamp: 1; }
      .block { display: block; }
      .absolute { position: absolute; }
      .h-5 { height: 20px; }
      ${x.injectedCss}
    `
    const main = document.createElement("main")
    const largeCard = (id: string, content: string, attributes = 'dir="auto"') => `
      <a class="bg-secondary relative block" id="${id}">
        <div class="relative"><img></div>
        <div class="absolute bottom-3"><div class="inline-flex h-5"><div class="line-clamp-1" ${attributes}>${content}</div></div></div>
      </a>`
    const smallCard = (id: string, headline: string, description: string) => `
      <a class="bg-secondary flex" id="${id}">
        <div class="p-3">
          <div class="text-secondary line-clamp-1">theverge.com</div>
          <div class="text-primary line-clamp-1">${headline}</div>
          <div class="text-secondary line-clamp-1">${description}</div>
        </div>
      </a>`
    main.innerHTML = `<article>${[
      largeCard("original", "Headline"),
      largeCard("loading", loading),
      largeCard("bilingual", translated),
      largeCard("failed", failed),
      largeCard("swapped", "标题", `dir="ltr" ${TRANSLATION_ONLY_ATTRIBUTE}`),
      smallCard("small", translated, loading),
    ].join("")}</article>`
    document.head.append(style)
    document.body.append(main)
    const computed = (element: Element) => window.getComputedStyle(element)
    const clampOf = (element: Element) => computed(element).getPropertyValue("-webkit-line-clamp")

    try {
      const layouts = Object.fromEntries(
        [...main.querySelectorAll("a.block")].map((card) => {
          const pill = card.querySelector(".h-5")!
          return [
            card.id,
            [
              clampOf(pill.firstElementChild!),
              computed(pill).height,
              computed(card).display,
              computed(card.querySelector(".absolute")!).position,
            ],
          ]
        }),
      )
      const untouched = ["1", "20px", "block", "absolute"]
      const grown = ["none", "auto", "grid", "relative"]
      expect(layouts).toEqual({
        original: untouched,
        loading: untouched,
        bilingual: grown,
        failed: grown,
        swapped: grown,
      })

      const small = [...main.querySelectorAll("#small [class*='line-clamp-']")].map(clampOf)
      expect(small).toEqual(["1", "none", "1"])
    } finally {
      main.remove()
      style.remove()
    }
  })

  // A quoted post that links an X Article keeps its own text in a column that
  // the full-width card squeezes to zero width. Unclamped, that text stacks one
  // word per line, and the row stretches the card to thousands of pixels with
  // a blank gap under it (issue #2805).
  it("keeps X's clamp on quoted post text hidden beside a quoted Article card", () => {
    const x = resolveSiteRule("https://x.com/home", BUILT_IN_SITE_RULES, [], [])
    const style = document.createElement("style")
    style.textContent = x.injectedCss ?? ""
    document.head.append(style)
    document.body.innerHTML = `
      <div>
        <div>
          <div>
            <div data-testid="article-cover-image"></div>
            <div><div dir="auto" id="article-preview" style="-webkit-line-clamp: 4"><span>Most bot teams get more expensive with every bot.</span></div></div>
          </div>
        </div>
        <div data-testid="testCondensedMedia"><div></div></div>
        <div><div><div data-testid="tweetText" id="hidden-quote-text" style="-webkit-line-clamp: 5"><span>20 Grok Bots that cost less to run than 3</span></div></div></div>
      </div>
      <div>
        <div data-testid="testCondensedMedia"><div><img alt=""></div></div>
        <div><div><div data-testid="tweetText" id="condensed-quote-text" style="-webkit-line-clamp: 5"><span>A quoted post with a photo beside its text</span></div></div></div>
      </div>
    `

    const unclampSelectors = [...style.sheet!.cssRules]
      .filter(
        (rule): rule is CSSStyleRule =>
          rule instanceof CSSStyleRule &&
          rule.style.getPropertyValue("-webkit-line-clamp") === "unset",
      )
      .map((rule) => rule.selectorText)
    const unclamped = ["article-preview", "hidden-quote-text", "condensed-quote-text"].filter(
      (id) => unclampSelectors.some((selector) => document.getElementById(id)!.matches(selector)),
    )
    style.remove()
    document.body.innerHTML = ""

    expect(unclamped).toEqual(["article-preview", "condensed-quote-text"])
  })

  it("lets JavDB titles and their inline translations wrap instead of clipping", () => {
    const resolved = resolveSiteRule("https://javdb.com/", BUILT_IN_SITE_RULES, [], [])
    expect(resolved.injectedCss).toContain("white-space: normal !important")
    expect(resolved.injectedCss).toContain("overflow: visible !important")
    expect(resolved.injectedCss).toContain("text-overflow: clip !important")
  })

  it("keeps Kaggle guide translations in flow while preserving card link overlays and inline atoms", () => {
    const resolved = resolveSiteRule(
      "https://www.kaggle.com/learn-guide/kaggle-competitions",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    const style = document.createElement("style")
    // Kaggle uses empty spans to stretch a card's link over its whole surface.
    // The same broad selector also catches our wrapper, content and spacer.
    style.textContent = `
      .learnGuide span {
        position: absolute;
        width: 100%;
        height: 100%;
        top: 0;
        left: 0;
        z-index: 1;
      }
      ${resolved.injectedCss}
    `
    const fixture = document.createElement("div")
    fixture.className = "learnGuide"
    fixture.innerHTML = `
      <a href="/competitions/titanic">Titanic<span data-overlay></span></a>
      <p>Source text<span class="read-frog-translated-content-wrapper">
        <span data-spacer>&nbsp;&nbsp;</span>
        <span class="read-frog-translated-inline-content">译文</span>
        <span class="read-frog-translated-block-content">段落译文</span>
        <span class="read-frog-inline-atom"><span data-formula>x</span></span>
      </span></p>
    `
    document.head.append(style)
    document.body.append(fixture)

    try {
      for (const selector of [
        ".read-frog-translated-content-wrapper",
        "[data-spacer]",
        ".read-frog-translated-inline-content",
        ".read-frog-translated-block-content",
      ]) {
        const computed = window.getComputedStyle(fixture.querySelector(selector)!)
        expect(computed.position).toBe("static")
        expect(computed.width).toBe("auto")
        expect(computed.height).toBe("auto")
        expect(computed.zIndex).toBe("auto")
      }

      for (const selector of ["[data-overlay]", ".read-frog-inline-atom", "[data-formula]"]) {
        const computed = window.getComputedStyle(fixture.querySelector(selector)!)
        expect(computed.position).toBe("absolute")
        expect(computed.width).toBe("100%")
        expect(computed.height).toBe("100%")
        expect(computed.zIndex).toBe("1")
      }
    } finally {
      fixture.remove()
      style.remove()
    }
  })

  // `linkedinFeed` shipped as `https://linkedin.com/feed/*`, but LinkedIn 301s the
  // bare host, so the extension only ever sees `www.linkedin.com` and the rule never
  // matched. Restoring it by adding `www` would be worse than leaving it dead: both of
  // its include selectors are stale, and `includeSelectors` is a whitelist. Verified
  // live on /feed/update/, the only `h1` is `h1.visually-hidden` ("Feed detail update",
  // 1x1px) and `.feed-shared-update-v2__description-wrapper` matches nothing, so the
  // whitelist would reduce every /feed/* page to translating a screen-reader label.
  // Same disposal as the other stale whitelists above: drop it, keep the site.
  it("does not resurrect the linkedinFeed whitelist that would blank out /feed/*", () => {
    expect(BUILT_IN_SITE_RULES.find((rule) => rule.id === "linkedinFeed")).toBeUndefined()

    const stale = BUILT_IN_SITE_RULES.filter((rule) =>
      (rule.includeSelectors ?? []).includes(".feed-shared-update-v2__description-wrapper"),
    )
    expect(stale).toEqual([])
  })

  // LinkedIn clips translations two ways: the collapsed post/comment body sits in
  // `.feed-shared-inline-show-more-text` (max-height:100px, overflow:hidden), and the
  // actor headline is `white-space:nowrap` + `text-overflow:ellipsis`. Measured live on
  // a post page: the comment body needed 164px inside a 100px box, and the comment
  // headline needed 1589px inside 416px. LinkedIn's own class rule beats a plain
  // single-class override, so `max-height` only lands with `!important`.
  it("unclamps LinkedIn post/comment bodies and lets actor headlines wrap", () => {
    for (const url of [
      "https://www.linkedin.com/feed/",
      // Logged-in permalink form: linkedin.com and /posts/ both land here.
      "https://www.linkedin.com/feed/update/urn:li:activity:7488678448039735296/",
      "https://www.linkedin.com/posts/example_post-activity-7485343256633942018-0UTg/",
    ]) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [])

      expect(resolved.matchedRuleIds).toContain("linkedin")
      expect(resolved.includeSelector).toBeNull()

      expect(resolved.injectedCss).toContain(".feed-shared-inline-show-more-text")
      expect(resolved.injectedCss).toContain("max-height: none !important")
      expect(resolved.injectedCss).toContain(".comments-comment-meta__description-subtitle")
      expect(resolved.injectedCss).toContain("white-space: normal !important")

      // linkedinFeed's surviving intent: skip page chrome. Verified in a real
      // logged-in browser driving the built extension — with these excludes the
      // nav and footer carry zero translation wrappers while the post and its
      // comments still translate.
      expect(resolved.excludeSelector).toContain("#global-nav")
      expect(resolved.excludeSelector).toContain(".global-footer-compact")
      expect(resolved.excludeSelector).toContain(".scaffold-layout__sidebar")

      // Post actor blocks collapsed into one oversized paragraph because
      // `.update-components-actor__meta-link` is an inline <a> wrapping the name,
      // the connection degree and the headline. An inline child makes its parent
      // `.update-components-actor__meta` a paragraph (traversal.ts), so the whole
      // block translated as one unit at the parent's 16px instead of the headline's
      // own 12px. The comment equivalent is already display:block and behaves
      // correctly, so forcing this one to a block node matches that.
      expect(resolved.forceBlockNodeSelector).toContain(".update-components-actor__meta-link")

      // The author's "Visit my website" link is the other inline <a> in that block.
      // It carries no stable class (`ember-view pb0` plus an auto-generated
      // `id="ember36"`), so it is matched as "the direct anchor child that is not the
      // profile link". Excluding it drops the last inline child, so
      // `.update-components-actor__meta` stops being a paragraph at all.
      expect(resolved.excludeSelector).toContain(
        ".update-components-actor__meta > a:not(.update-components-actor__meta-link)",
      )

      // Forcing the anchor to a block node promotes `.update-components-actor__title`
      // (the author name plus the "• 3rd+" degree) to its own paragraph, which then
      // gets transliterated — "Ruffin Mitchener" became "拉芬·米切纳". Names are not
      // content to translate, so the title is excluded outright.
      expect(resolved.excludeSelector).toContain(".update-components-actor__title")
    }
  })

  // Vercel `prose-vercel` docs hide `[data-docs-heading] a span`, which also
  // hides Read Frog's injected wrapper once it lands inside the heading anchor.
  // See https://github.com/mengxi-ream/read-frog/issues/1050
  it("un-hides translations inside Vercel doc headings (issue #1050)", () => {
    for (const url of [
      "https://ai-sdk.dev/docs/foundations/providers-and-models",
      "https://vercel.com/docs",
    ]) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [])
      expect(resolved.injectedCss).toContain(
        "[data-docs-heading] .read-frog-translated-content-wrapper",
      )
      expect(resolved.injectedCss).toContain("visibility:visible!important")
    }
  })

  // raea.io draws [data-ink] lines as canvas ink and sets their text to
  // transparent, so a translation inside them is invisible. While a translation
  // is on the page the rule restores the text color and hides that canvas.
  // See https://github.com/mengxi-ream/read-frog/issues/2515
  it("shows raea.io inked letter lines as plain text while translated (issue #2515)", () => {
    const resolved = resolveSiteRule("https://raea.io/why/", BUILT_IN_SITE_RULES, [], [])

    expect(resolved.matchedRuleIds).toContain("raea")
    expect(resolved.injectedCss).toContain("body .letter.ink-on [data-ink]")
    expect(resolved.injectedCss).toContain(".letter > canvas[aria-hidden='true']")

    const style = document.createElement("style")
    style.textContent = `
      :root { --foreground: rgb(245, 245, 245); }
      .letter.ink-on [data-ink] { color: #0000; }
      ${resolved.injectedCss}
    `
    const fixture = document.createElement("div")
    fixture.className = "letter ink-on"
    fixture.innerHTML = `
      <canvas aria-hidden="true"></canvas>
      <p data-ink id="bilingual">English<span class="read-frog-translated-content-wrapper">译文</span></p>
      <p data-ink data-read-frog-translation-only id="only">译文</p>
    `
    document.head.append(style)
    document.body.append(fixture)

    try {
      expect(window.getComputedStyle(fixture.querySelector("canvas")!).display).toBe("none")
      for (const id of ["bilingual", "only"]) {
        const color = window.getComputedStyle(fixture.querySelector(`#${id}`)!).color
        expect(color).not.toBe("rgba(0, 0, 0, 0)")
      }
    } finally {
      fixture.remove()
      style.remove()
    }

    const elsewhere = resolveSiteRule("https://example.com/", BUILT_IN_SITE_RULES, [], [])
    expect(elsewhere.matchedRuleIds).not.toContain("raea")
  })

  it("keeps visible Ubiquiti Community release virtual-list items walkable", () => {
    const resolved = resolveSiteRule(
      "https://community.ui.com/releases/Community-Update-2026-08-04/a1179dd3-e973-4495-97de-bb992962b49d",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )

    expect(resolved.matchedRuleIds).toContain("ui-community-releases")
    expect(resolved.injectedCss).toContain("[style*='visibility: hidden']")
    expect(resolved.injectedCss).toContain(":has(> div[style*='position: absolute']")
    expect(resolved.injectedCss).toContain("visibility: visible !important")

    const outsideReleases = resolveSiteRule(
      "https://community.ui.com/questions/example",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    expect(outsideReleases.matchedRuleIds).not.toContain("ui-community-releases")
  })

  it("excludes the X Chat send-time overlay without touching x.com timelines", () => {
    const resolved = resolveSiteRule(
      "https://chat.x.com/252792134-1085738455986913280",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )

    expect(resolved.matchedRuleIds).toContain("readfrog-x-chat")
    // The footer root covers every branch that renders it (aria-hidden spacer,
    // absolute overlay, and the `contents` wrapper used for long messages).
    expect(resolved.excludeSelector).toContain("div.flex.items-center.ml-auto.shrink-0.gap-1")
    // Its overlay wrapper must stay walkable: excluding that too hides it from
    // unwrapDeepestOnlyHTMLChild and moves the translation wrapper's insertion
    // point into the bubble's pre-wrap text block.
    expect(resolved.excludeSelector).not.toContain("inset-e-0")
    // chat.x.com is a separate host: the `twitter` rule's tweet whitelist must
    // not leak in, or every chat bubble would fall outside the include scope.
    expect(resolved.matchedRuleIds).not.toContain("twitter")
    expect(resolved.includeSelector).toBeNull()

    const timeline = resolveSiteRule("https://x.com/home", BUILT_IN_SITE_RULES, [], [])
    expect(timeline.matchedRuleIds).not.toContain("readfrog-x-chat")
  })

  // `.x6s0dn4.x78zum5` is only Meta's atomic `align-items:center` + `display:flex`.
  // It is meant for nav items and the like/reply/repost rows, but on the
  // logged-in "For you" home the wrapper around the composer and the whole feed
  // carries the same two classes, so excluding it blanked out every post there.
  it("excludes Threads nav and action rows without excluding the logged-in home feed", () => {
    const resolved = resolveSiteRule("https://www.threads.com/", BUILT_IN_SITE_RULES, [], [])
    expect(resolved.matchedRuleIds).toContain("threads")
    const excludeSelector = resolved.excludeSelector
    expect(excludeSelector).not.toBeNull()

    document.body.innerHTML = `
      <div class="x6s0dn4 x78zum5 x2lah0s" id="nav-item"><span>For you</span></div>
      <div class="x6s0dn4 x78zum5 x1q0g3np" id="feed-wrapper">
        <div data-pressable-container="true">
          <span dir="auto" id="post-body">I just found out iPhones show all your duplicate pictures</span>
          <div class="x6s0dn4 x78zum5" id="action-row"><span>46</span><span>20</span></div>
        </div>
      </div>
    `
    const byId = (id: string) => document.getElementById(id)!

    expect(byId("feed-wrapper").matches(excludeSelector!)).toBe(false)
    expect(byId("post-body").closest(excludeSelector!)).toBeNull()
    expect(byId("nav-item").matches(excludeSelector!)).toBe(true)
    expect(byId("action-row").matches(excludeSelector!)).toBe(true)
    document.body.innerHTML = ""
  })

  it("applies the Xiaohongshu rule on rednote.com, where overseas visitors land (issue #2662)", () => {
    for (const url of ["https://www.xiaohongshu.com/explore", "https://www.rednote.com/explore"]) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [])

      expect(resolved.matchedRuleIds).toContain("xiaohongshu.com")
    }
  })

  it("does not restrict Steam app pages to an obsolete iframe include (issue #1923)", () => {
    const resolved = resolveSiteRule(
      "https://store.steampowered.com/app/2453660/Hoop_Land/",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )

    expect(resolved.matchedRuleIds).toContain("steampoweredApp")
    expect(resolved.includeSelector).toBeNull()
  })

  it("keeps the youtube rule in sync with the subtitle class constants", () => {
    const youtube = BUILT_IN_SITE_RULES.find((rule) => rule.id === "readfrog-youtube")
    expect(youtube).toBeDefined()
    expect(youtube!.excludeSelectors).toEqual(
      expect.arrayContaining([
        YOUTUBE_NATIVE_SUBTITLES_CLASS,
        `.${SUBTITLES_VIEW_CLASS}`,
        `.${STATE_MESSAGE_CLASS}`,
        `.${TRANSLATE_BUTTON_CLASS}`,
      ]),
    )
  })

  it("unclamps YouTube watch titles with or without an h1 wrapper", () => {
    const resolved = resolveSiteRule(
      "https://www.youtube.com/watch?v=video-id",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )

    expect(resolved.injectedCss).toContain("h1.ytd-watch-metadata")
    expect(resolved.injectedCss).toContain("yt-formatted-string.ytd-watch-metadata")
  })

  // A translation is added at the end of its text, which is the part YouTube
  // folds away.
  it("unfolds YouTube's comments, search snippets and Shorts titles where they hold a translation", () => {
    const youtube = resolveSiteRule(
      "https://www.youtube.com/watch?v=video-id",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    const style = document.createElement("style")
    style.textContent = `
      .metadata-snippet-container-one-line.ytd-video-renderer { white-space: nowrap; }
      .ytShortsVideoTitleViewModelShortsVideoTitle { -webkit-line-clamp: 1; }
      ${youtube.injectedCss}
    `
    document.head.append(style)
    const limitsAround = (added: string) => {
      const text = `Some text<span class="${CONTENT_WRAPPER_CLASS}">${added}</span>`
      const buttons = `<button id="less"></button><button id="more"></button>`
      // YouTube sets an expander's limit inline, so only !important beats it.
      document.body.innerHTML = `
        <ytd-expander class="comment" should-use-number-of-lines style="--ytd-expander-max-lines: 4">
          <div id="content-text">${text}</div>${buttons}
        </ytd-expander>
        <ytd-expander class="post-card"><div id="content-text">${text}</div>${buttons}</ytd-expander>
        <ytd-expander class="channel-video" should-use-number-of-lines disable-toggle style="--ytd-expander-max-lines: 7">
          <div>${text}</div>${buttons}
        </ytd-expander>
        <div class="metadata-snippet-container-one-line ytd-video-renderer">${text}</div>
        <h1 class="ytShortsVideoTitleViewModelShortsVideoTitle">${text}</h1>
      `
      const styleOf = (selector: string, property: string) =>
        window.getComputedStyle(document.querySelector(selector)!).getPropertyValue(property)
      const expander = (selector: string) => [
        styleOf(selector, "--ytd-expander-max-lines"),
        styleOf(`${selector} > #more`, "display"),
        styleOf(`${selector} > #less`, "display"),
      ]
      return {
        comment: expander(".comment"),
        // Folds by height, which the rule doesn't undo.
        postCard: expander(".post-card"),
        // A preview: its Read more links to the video.
        channelVideo: expander(".channel-video"),
        snippet: styleOf(".metadata-snippet-container-one-line", "white-space"),
        shorts: styleOf(".ytShortsVideoTitleViewModelShortsVideoTitle", "-webkit-line-clamp"),
      }
    }

    const folded = limitsAround(`<span class="${SPINNER_CLASS}"></span>`)
    const unfolded = [
      INLINE_CONTENT_CLASS,
      BLOCK_CONTENT_CLASS,
      TRANSLATION_ERROR_CONTAINER_CLASS,
    ].map((name) => limitsAround(`<span class="${name}">Çeviri</span>`))
    style.remove()
    document.body.innerHTML = ""

    expect(folded).toEqual({
      comment: ["4", "inline-block", "inline-block"],
      postCard: ["", "inline-block", "inline-block"],
      channelVideo: ["7", "inline-block", "inline-block"],
      snippet: "nowrap",
      shorts: "1",
    })
    for (const limits of unfolded) {
      expect(limits).toEqual({
        ...folded,
        comment: ["1000", "none", "none"],
        snippet: "normal",
        shorts: "none",
      })
    }
  })

  it("excludes the hltv.org navigation whose overflow handler loops on width changes (#1831)", () => {
    const resolved = resolveSiteRule(
      "https://www.hltv.org/matches/2395002/furia-vs-falcons-iem-cologne-major-2026",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    expect(resolved.excludeSelector).toContain("[data-nav-item]")
    expect(resolved.excludeSelector).toContain("[data-nav-extras]")
    expect(resolved.excludeSelector).toContain(".navbar")
  })

  it("excludes hltv.org comment metadata bars (floor number, author, time, votes)", () => {
    const resolved = resolveSiteRule(
      "https://www.hltv.org/matches/2395002/furia-vs-falcons-iem-cologne-major-2026",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    // .forum-topbar carries the floor number (a.replyNum), fan badge, flag and
    // author anchor; .forum-bottombar carries the timestamp (span.time) and the
    // vote button with its login tooltip. Post bodies live outside both bars.
    expect(resolved.excludeSelector).toContain(".forum-topbar")
    expect(resolved.excludeSelector).toContain(".forum-bottombar")
  })

  it("does not restrict migrated sites to stale include selectors", () => {
    const restoredSites = [
      ["newyorker", "https://www.newyorker.com/news/the-lede/example"],
      ["scmp", "https://www.scmp.com/news/china/politics/article/example"],
      ["android", "https://developer.android.com/develop/ui/compose/documentation"],
      ["thehackernews", "https://thehackernews.com/2026/07/example.html"],
      ["artstationLearning", "https://www.artstation.com/learning/courses/example"],
      ["artstationBlog", "https://www.artstation.com/blogs/example/example"],
      ["figmaCommunity", "https://www.figma.com/community/file/example"],
      ["construct", "https://www.construct.net/en/forum"],
      ["construct", "https://www.construct.net/en/make-games/manuals/construct-3"],
      ["wandb", "https://wandb.ai/site/reports/"],
      [
        "wandb",
        "https://wandb.ai/stacey/estuary/reports/When-Inception-ResNet-V2-is-too-slow--Vmlldzo3MDcxMA",
      ],
      ["lowendtalk", "https://lowendtalk.com/categories"],
      ["lowendtalk", "https://lowendtalk.com/search?Search=ipv6+tunnel"],
      ["lowendtalk", "https://lowendtalk.com/discussion/222844/example"],
    ] as const

    for (const [id, url] of restoredSites) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [])
      expect(resolved.matchedRuleIds).toContain(id)
      expect(resolved.includeSelector).toBeNull()
    }
  })

  // The whole page translates, so the excludes are all that keeps LowEndTalk's
  // names out: usernames come back transliterated, and the Thanked by box gets
  // an inserted translation wrapped in parentheses by the site's own
  // `div.ThankedByBox > span.ThankedBy > span::before/::after` rules. `.Author`
  // goes out whole because translation-only mode serializes a header's run as
  // HTML, which carried the excluded `.Username` and the avatar's title/alt.
  it("keeps LowEndTalk usernames and name lists out of the translation", () => {
    const resolved = resolveSiteRule(
      "https://lowendtalk.com/discussion/222844/example",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )

    expect(resolved.excludeSelector?.split(",")).toEqual([
      ".ClearFix .Count",
      ".Author",
      ".Username",
      ".ThankedByBox",
      ".PanelInThisDiscussion",
    ])
  })

  it("matches current Microsoft Store URLs without a dead PRE-only scope", () => {
    for (const url of [
      "https://apps.microsoft.com/store/detail/example/9nksqgp7f2nh",
      "https://apps.microsoft.com/detail/9nksqgp7f2nh",
    ]) {
      const microsoft = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [])

      expect(microsoft.matchedRuleIds).toContain("microsoft")
      expect(microsoft.includeSelector).toBeNull()
    }
  })

  it("uses class selectors for ArtStation blog card chrome", () => {
    const rule = BUILT_IN_SITE_RULES.find((candidate) => candidate.id === "artstationBlog")
    expect(rule?.excludeSelectors).toContain(".blog-card-thumbnail")
    expect(rule?.excludeSelectors).toContain(".blog-card-header")
    expect(rule?.excludeSelectors).not.toContain("blog-card-thumbnail")
    expect(rule?.excludeSelectors).not.toContain("blog-card-header")

    const resolved = resolveSiteRule(
      "https://www.artstation.com/blogs",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    expect(resolved.excludeSelector).toContain(".blog-card-thumbnail")
    expect(resolved.excludeSelector).toContain(".blog-card-header")
  })

  it("does not ship a strict scope that only targets hard-blocked PRE content", () => {
    const preOnlyRules = BUILT_IN_SITE_RULES.filter(
      (rule) =>
        rule.includeSelectors?.length === 1 &&
        rule.includeSelectors[0]!.trim().toLowerCase() === "pre",
    )

    expect(preOnlyRules).toEqual([])
  })

  // SillyTavern renders backtick narration as <p><code>…</code></p>. CODE sits
  // in DONT_WALK_BUT_TRANSLATE_TAGS, so a code-only paragraph never became a
  // translation unit while its text was already included whenever any sibling
  // text existed. SillyTavern is self-hosted, so the rule keys on localhost;
  // LAN-IP/reverse-proxy users add a user rule with the same field.
  // See https://github.com/mengxi-ream/read-frog/issues/1951
  it("un-blocks CODE on localhost for SillyTavern narration (issue #1951)", () => {
    for (const url of ["http://localhost:8000/", "http://127.0.0.1:8000/chat"]) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [])

      expect(resolved.matchedRuleIds).toContain("sillytavern")
      expect(resolved.dontWalkButTranslateTags).not.toBeNull()
      expect(resolved.dontWalkButTranslateTags!.has("CODE")).toBe(false)
      expect(resolved.dontWalkButTranslateTags!.has("TIME")).toBe(true)
    }

    const elsewhere = resolveSiteRule("https://example.com/", BUILT_IN_SITE_RULES, [], [])
    expect(elsewhere.dontWalkButTranslateTags).toBeNull()

    const disabled = resolveSiteRule(
      "http://localhost:8000/",
      BUILT_IN_SITE_RULES,
      [],
      ["sillytavern"],
    )
    expect(disabled.dontWalkButTranslateTags).toBeNull()
  })

  // Alibaba's RFQ detail page renders the buyer's hand-written request body in
  // `<pre class="value">` (Details / 详细描述). PRE sits in
  // DONT_WALK_AND_TRANSLATE_TAGS and `readfrog-plain-text-document` only
  // matches plain-text and markdown documents, so on this
  // text/html page the whole body was dropped from the walk while every sibling
  // field (Product Name, Category, Quantity) translated normally.
  it("un-blocks PRE on Alibaba's RFQ sourcing portal", () => {
    const resolved = resolveSiteRule(
      "https://sourcing.alibaba.com/rfq_detail.htm?p=ID1op9Nz9xuJFsQZPZUe4DBR",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )

    expect(resolved.matchedRuleIds).toContain("alibaba-sourcing-rfq")
    expect(resolved.dontWalkTags).not.toBeNull()
    expect(resolved.dontWalkTags!.has("PRE")).toBe(false)
    expect(resolved.dontWalkTags!.has("SCRIPT")).toBe(true)

    const elsewhere = resolveSiteRule("https://www.alibaba.com/", BUILT_IN_SITE_RULES, [], [])
    expect(elsewhere.dontWalkTags).toBeNull()

    const disabled = resolveSiteRule(
      "https://sourcing.alibaba.com/rfq_detail.htm",
      BUILT_IN_SITE_RULES,
      [],
      ["alibaba-sourcing-rfq"],
    )
    expect(disabled.dontWalkTags).toBeNull()
  })

  // A GameFAQs text guide is a text/html page whose whole body is a run of
  // `<pre id="faqspan-N">` blocks, so the PRE block left nothing to translate
  // but the page chrome. `readfrog-plain-text-document` does not apply to
  // text/html.
  it("un-blocks PRE on GameFAQs guide pages only", () => {
    for (const url of [
      "https://gamefaqs.gamespot.com/psp/611279-shin-megami-tensei-persona-2-innocent-sin/faqs/63674",
      "https://gamefaqs.gamespot.com/psp/611279-shin-megami-tensei-persona-2-innocent-sin/faqs/63674?page=2",
      "https://gamefaqs.gamespot.com/ps/197340-final-fantasy-vii/faqs/80373/materia",
    ]) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [])

      expect(resolved.matchedRuleIds).toContain("gamefaqs-guides")
      expect(resolved.dontWalkTags).not.toBeNull()
      expect(resolved.dontWalkTags!.has("PRE")).toBe(false)
      expect(resolved.dontWalkTags!.has("SCRIPT")).toBe(true)
    }

    for (const url of [
      "https://gamefaqs.gamespot.com/",
      "https://gamefaqs.gamespot.com/psp/611279-shin-megami-tensei-persona-2-innocent-sin/faqs",
      "https://gamefaqs.gamespot.com/boards/611279-shin-megami-tensei-persona-2-innocent-sin",
    ]) {
      expect(resolveSiteRule(url, BUILT_IN_SITE_RULES, [], []).dontWalkTags).toBeNull()
    }

    const disabled = resolveSiteRule(
      "https://gamefaqs.gamespot.com/psp/611279-shin-megami-tensei-persona-2-innocent-sin/faqs/63674",
      BUILT_IN_SITE_RULES,
      [],
      ["gamefaqs-guides"],
    )
    expect(disabled.dontWalkTags).toBeNull()
  })

  // Stock Bugzilla renders every comment as <pre class="bz_comment_text">, so
  // the PRE block left a bug page's comments untranslated on instances using
  // that markup (#2686). bugzilla.mozilla.org and bugs.webkit.org render
  // comments as <div> and already translated. The rule matches show_bug.cgi on
  // any host; bugs.gentoo.org is listed too because its page script rewrites
  // every bug page's address to /<id>.
  it("un-blocks only the comment <pre> on Bugzilla bug pages, on any host", () => {
    for (const url of [
      "https://bugs.gentoo.org/988058",
      "https://bugs.gentoo.org/988058#c1",
      "https://bugs.gentoo.org/show_bug.cgi?id=988058",
      "https://bugzilla.kernel.org/show_bug.cgi?id=213143",
      "https://bugzilla.redhat.com/show_bug.cgi?id=2000000",
      "https://bugs.kde.org/show_bug.cgi?id=500000",
      "https://bugzilla.gnome.org/show_bug.cgi?id=700000",
      "https://gcc.gnu.org/bugzilla/show_bug.cgi?id=100000",
      "https://sourceware.org/bugzilla/show_bug.cgi?id=30000",
      "https://bugzilla.mozilla.org/show_bug.cgi?id=1500000",
      "http://bugzilla.example.internal/tracker/bugs/show_bug.cgi?id=7",
    ]) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [])

      expect(resolved.matchedRuleIds).toContain("bugzilla-comments")
      expect(resolved.dontWalkTags).not.toBeNull()
      expect(resolved.dontWalkTags!.has("PRE")).toBe(false)
      expect(resolved.dontWalkTags!.has("SCRIPT")).toBe(true)
    }

    for (const url of [
      "https://bugzilla.kernel.org/",
      "https://bugzilla.kernel.org/buglist.cgi?product=Drivers",
      "https://bugzilla.redhat.com/attachment.cgi?id=1234",
      "https://gcc.gnu.org/bugzilla/",
      "https://example.com/blog/show_bug.cgi.html",
    ]) {
      expect(resolveSiteRule(url, BUILT_IN_SITE_RULES, [], []).matchedRuleIds).not.toContain(
        "bugzilla-comments",
      )
    }

    const { excludeSelector } = resolveSiteRule(
      "https://bugzilla.mozilla.org/show_bug.cgi?id=1500000",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    expect(excludeSelector).not.toBeNull()

    document.body.innerHTML = `
      <pre class="bz_comment_text" id="comment">The system fails to boot.</pre>
      <pre class="bz_comment_text collapsed" id="collapsed">Marked as obsolete.</pre>
      <pre id="user-story">As a user, I want…</pre>
      <pre id="commit-urls">https://commits.webkit.org/1@main</pre>
      <div class="comment-text markdown-body"><pre id="fenced"><code>const x = 1</code></pre></div>
    `
    const matches = (id: string) => document.getElementById(id)!.matches(excludeSelector!)

    expect(matches("comment")).toBe(false)
    expect(matches("collapsed")).toBe(false)
    expect(matches("user-story")).toBe(true)
    expect(matches("commit-urls")).toBe(true)
    expect(matches("fenced")).toBe(true)
    document.body.innerHTML = ""

    const disabled = resolveSiteRule(
      "https://bugzilla.kernel.org/show_bug.cgi?id=213143",
      BUILT_IN_SITE_RULES,
      [],
      ["bugzilla-comments"],
    )
    expect(disabled.dontWalkTags).toBeNull()
  })

  // A browser shows a .txt or .md file as one generated <pre> holding the whole
  // file. memu.so serves SKILL.md as text/markdown, which the old hard-coded
  // text/plain check left untranslated; the rule keys on document type, so it
  // covers every host, local files, and the data:/blob: frames page
  // translation injects into (which the hard-coded check also reached).
  it("un-blocks PRE in documents the browser shows as plain text, on any URL", () => {
    for (const [url, contentType] of [
      ["https://memu.so/SKILL.md", "text/markdown"],
      ["https://raw.githubusercontent.com/psf/requests/main/src/requests/api.py", "text/plain"],
      ["http://localhost:8000/notes/README.md", "text/x-markdown"],
      ["file:///Users/someone/notes.txt", "text/plain"],
      ["data:text/plain;charset=utf-8,First%20paragraph.%0A%0ASecond%20paragraph.", "text/plain"],
      ["blob:https://example.com/0f2b6a3e-1111-4c2e-9a77-2f6f0a1c9d10", "text/plain"],
    ] as const) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [], contentType)

      expect(resolved.matchedRuleIds).toContain("readfrog-plain-text-document")
      expect(resolved.dontWalkTags).not.toBeNull()
      expect(resolved.dontWalkTags!.has("PRE")).toBe(false)
      expect(resolved.dontWalkTags!.has("SCRIPT")).toBe(true)
    }

    for (const [url, contentType] of [
      ["https://memu.so/SKILL.md", "text/html"],
      ["https://example.com/data.json", "application/json"],
      ["https://example.com/feed.xml", "text/xml"],
      // Background callers resolve a URL without a document.
      ["https://memu.so/SKILL.md", undefined],
    ] as const) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [], contentType)

      expect(resolved.matchedRuleIds).not.toContain("readfrog-plain-text-document")
      expect(resolved.dontWalkTags).toBeNull()
    }

    const disabled = resolveSiteRule(
      "https://memu.so/SKILL.md",
      BUILT_IN_SITE_RULES,
      [],
      ["readfrog-plain-text-document"],
      "text/markdown",
    )
    expect(disabled.dontWalkTags).toBeNull()
  })

  it("lets a user rule block PRE again in plain-text documents on one site", () => {
    const userRule = { id: "user-logs", matches: "logs.example.com", "dontWalkTags.add": ["PRE"] }

    const onSite = resolveSiteRule(
      "https://logs.example.com/build.txt",
      BUILT_IN_SITE_RULES,
      [userRule],
      [],
      "text/plain",
    )
    expect(onSite.matchedRuleIds).toContain("readfrog-plain-text-document")
    expect(onSite.dontWalkTags!.has("PRE")).toBe(true)

    const elsewhere = resolveSiteRule(
      "https://other.example.com/build.txt",
      BUILT_IN_SITE_RULES,
      [userRule],
      [],
      "text/plain",
    )
    expect(elsewhere.dontWalkTags!.has("PRE")).toBe(false)
  })

  // Tag-set deltas are last-wins in rule order, so a rule that applies
  // everywhere must come before every site rule or it would silently override
  // them (e.g. un-block PRE on a site whose rule blocks it).
  it("keeps every rule that applies everywhere ahead of the site rules", () => {
    const appliesEverywhere = (rule: (typeof BUILT_IN_SITE_RULES)[number]) => {
      const patterns = Array.isArray(rule.matches) ? rule.matches : [rule.matches]
      return patterns.some((pattern) => ["*", "<all_urls>"].includes(pattern.trim()))
    }
    const firstSiteRule = BUILT_IN_SITE_RULES.findIndex((rule) => !appliesEverywhere(rule))
    const lateGlobalRules = BUILT_IN_SITE_RULES.slice(firstSiteRule)
      .filter(appliesEverywhere)
      .map((rule) => rule.id)

    expect(firstSiteRule).toBeGreaterThan(0)
    expect(lateGlobalRules).toEqual([])
  })

  // A plain-text RFC renders its whole body in <pre>, so the PRE block left
  // nothing to translate (#2427). v3 RFCs keep code and figures in <pre>,
  // which must stay out of the walk.
  it("un-blocks plain-text RFC bodies but keeps v3 RFC code and figures out", () => {
    for (const url of [
      "https://www.rfc-editor.org/info/rfc2104/",
      "https://www.rfc-editor.org/rfc/rfc2104.html",
      "https://datatracker.ietf.org/doc/html/rfc2104",
      "https://datatracker.ietf.org/doc/rfc2104/",
      "https://datatracker.ietf.org/doc/draft-ietf-httpbis-semantics/",
      "https://www.rfc-editor.org/info/rfc9110/",
    ]) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [])

      expect(resolved.matchedRuleIds).toContain("ietf-rfc-plaintext")
      expect(resolved.dontWalkTags).not.toBeNull()
      expect(resolved.dontWalkTags!.has("PRE")).toBe(false)
      expect(resolved.dontWalkTags!.has("SCRIPT")).toBe(true)
    }

    for (const url of [
      "https://www.rfc-editor.org/",
      "https://www.rfc-editor.org/search/rfc_search.php",
      "https://datatracker.ietf.org/doc/search",
      "https://datatracker.ietf.org/",
    ]) {
      expect(resolveSiteRule(url, BUILT_IN_SITE_RULES, [], []).matchedRuleIds).not.toContain(
        "ietf-rfc-plaintext",
      )
    }

    const { excludeSelector } = resolveSiteRule(
      "https://www.rfc-editor.org/info/rfc9110/",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    expect(excludeSelector).not.toBeNull()

    document.body.innerHTML = `
      <div class="rfc-content rfc-content-type-plaintext">
        <pre id="title-page">Abstract<span class="grey" id="header">RFC 2104</span></pre>
        <pre class="newpage" id="page"> body</pre>
      </div>
      <div class="rfc-content rfc-content-type-xml2rfc">
        <div class="bg-gray-100"><pre class="" id="info-figure">UA ==== O</pre></div>
      </div>
      <div class="artwork"><pre id="artwork">UA ==== O</pre></div>
      <pre class="lang-abnf9110 sourcecode" id="abnf">token = 1*tchar</pre>
    `
    const matches = (id: string) => document.getElementById(id)!.matches(excludeSelector!)

    expect(matches("title-page")).toBe(false)
    expect(matches("page")).toBe(false)
    expect(matches("header")).toBe(true)
    expect(matches("info-figure")).toBe(true)
    expect(matches("artwork")).toBe(true)
    expect(matches("abnf")).toBe(true)
    document.body.innerHTML = ""
  })

  // The header dropdowns open on `li:hover`, so no mutation ever brings the
  // walk back to them once it skipped them as display: none (Featurebase #141).
  it("walks The North Face Korea's CSS-only header menus while hidden", () => {
    for (const url of [
      "https://www.thenorthfacekorea.co.kr/",
      "https://thenorthfacekorea.co.kr/mens",
    ]) {
      const resolved = resolveSiteRule(url, BUILT_IN_SITE_RULES, [], [])

      expect(resolved.matchedRuleIds).toContain("thenorthfacekorea")
      expect(resolved.walkHiddenSelector).toBe(".header-gnb .twoDepth_wrap")
    }

    const elsewhere = resolveSiteRule("https://example.com/", BUILT_IN_SITE_RULES, [], [])
    expect(elsewhere.walkHiddenSelector).toBeNull()
  })

  it("retains independently verified content roots that cover their full match scope", () => {
    const paulGraham = resolveSiteRule(
      "https://paulgraham.com/greatwork.html",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    expect(paulGraham.includeSelector).toBe("font[face=verdana]")

    const ubuntu = resolveSiteRule(
      "https://manpages.ubuntu.com/manpages/noble/man1/ls.1.html",
      BUILT_IN_SITE_RULES,
      [],
      [],
    )
    expect(ubuntu.matchedRuleIds).toContain("ubuntu")
    expect(ubuntu.includeSelector).toBe("#manpage-content")
  })
})
