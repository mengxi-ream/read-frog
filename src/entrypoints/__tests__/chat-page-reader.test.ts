// @vitest-environment jsdom

/**
 * What Chat's `read_page` gets from a page that page translation has changed, through the
 * whole content-script pipeline.
 *
 * What the reader has to undo is whatever the REAL translation leaves on the page: where
 * each mode puts its wrappers, how the planner spreads a translation over the site's text
 * nodes and attributes, what the fallback displaces. So this file runs the real traversal,
 * walker and both modes with their records, then the real reader script with Defuddle, and
 * `renderPageRead`. Mocked: the provider call, which answers in Chinese, the config it
 * reads, the small-paragraph and target-language filters, decoration and messaging.
 */
import type { ExtractedPage } from "@/utils/chat/read-page"
import { EBOOK_SECTION_DOCUMENT_ATTRIBUTE } from "@read-frog/definitions"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PAGE_MAX_CHARS, renderPageRead } from "@/utils/chat/read-page"
import { estimateTokens } from "@/utils/chat/tokens"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { SPINNER_CLASS } from "@/utils/constants/dom-labels"
import { restoreSourceInCopy } from "@/utils/host/translate/dom/translation-cleanup"
import { extractPageMarkdown } from "@/utils/host/translate/webpage-context"
import { PageTranslationManager } from "../content-runtime/host/translation-control/page-translation"

const {
  mockGetLocalConfig,
  mockSendMessage,
  mockTranslateTextForPage,
  mockTranslateTextForPageTitle,
  mockValidateTranslationConfigAndToast,
} = vi.hoisted(() => ({
  mockGetLocalConfig: vi.fn<(...args: any[]) => any>(),
  mockSendMessage: vi.fn<(...args: any[]) => any>(),
  mockTranslateTextForPage: vi.fn<(...args: any[]) => any>(),
  mockTranslateTextForPageTitle: vi.fn<(...args: any[]) => any>(),
  mockValidateTranslationConfigAndToast: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/config/storage", () => ({ getLocalConfig: mockGetLocalConfig }))
vi.mock("@/utils/host/translate/filter-small-paragraph", () => ({
  shouldFilterSmallParagraph: vi.fn<(...args: any[]) => any>().mockResolvedValue(false),
}))
vi.mock("@/utils/host/translate/target-language-skip", () => ({
  shouldSkipAsTargetLanguage: vi.fn<(...args: any[]) => any>().mockResolvedValue(false),
}))
vi.mock("@/utils/host/translate/translate-text", () => ({
  validateTranslationConfigAndToast: mockValidateTranslationConfigAndToast,
}))
vi.mock("@/utils/host/translate/translate-variants", () => ({
  translateTextForPage: mockTranslateTextForPage,
  translateTextForPageTitle: mockTranslateTextForPageTitle,
}))
vi.mock("@/utils/host/translate/ui/decorate-translation", () => ({
  decorateTranslationNode: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
}))
vi.mock("@/utils/logging/setup", () => ({ setupContentScriptLogging: vi.fn<() => void>() }))
vi.mock("@/utils/message", () => ({ sendMessage: mockSendMessage }))
vi.mock("@/utils/providers/provider-ref", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/providers/provider-ref")>()),
  checkProviderAvailability: vi.fn<(...args: any[]) => any>(async (provider: unknown) => ({
    available: true,
    providerRef: { kind: "local", config: provider },
  })),
}))

/** Reports every element as in view, a moment after it is observed. */
class MockIntersectionObserver {
  private readonly targets = new Set<Element>()
  private reporting = false

  constructor(private readonly callback: IntersectionObserverCallback) {}

  observe(target: Element): void {
    this.targets.add(target)
    if (this.reporting) return
    this.reporting = true
    setTimeout(() => {
      this.reporting = false
      const entries = [...this.targets].map(
        (observed) => ({ isIntersecting: true, target: observed }) as IntersectionObserverEntry,
      )
      if (entries.length > 0) this.callback(entries, this as unknown as IntersectionObserver)
    }, 0)
  }

  unobserve(target: Element): void {
    this.targets.delete(target)
  }

  disconnect(): void {
    this.targets.clear()
  }
}

const TITLE = "How frogs jump"

/**
 * The article's text with its translation. translationOnly sends a paragraph as HTML, so
 * a sentence with an element in it is listed by the text on each side of the element.
 */
const TRANSLATIONS: [english: string, chinese: string][] = [
  [TITLE, "青蛙如何跳跃"],
  ["Frogs store energy in their tendons before a jump.", "青蛙在起跳前把能量储存在肌腱里。"],
  ["Its ", "它的"],
  ["plantaris muscle", "跖肌"],
  [" stretches the tendon like a spring.", "像弹簧一样拉伸肌腱。"],
  ["The legs unfold in a tenth of a second.", "双腿在十分之一秒内展开。"],
  ["Landing", "落地"],
  ["A wood frog lands on its forelimbs first.", "林蛙先用前肢着地。"],
  ["Tree frogs climb with sticky toe pads.", "树蛙靠有黏性的趾垫攀爬。"],
  ["Bullfrogs leap two metres.", "牛蛙能跳两米远。"],
  ["Read about tadpoles first.", "先阅读蝌蚪的部分。"],
  ["Pond frogs call at night.", "池蛙在夜里鸣叫。"],
  ["River frogs call at dawn.", "河蛙在黎明鸣叫。"],
]

/** Attribute values, which only translationOnly sends: bilingual sends a paragraph's text. */
const ATTRIBUTE_TRANSLATIONS: [english: string, chinese: string][] = [
  ["Muscle anatomy", "肌肉解剖"],
  ["A frog in mid jump", "跳跃中的青蛙"],
]

/** A piece of every paragraph, which a reading of the page in its own language has once. */
const ORIGINALS = [
  "Frogs store energy in their tendons before a jump.",
  "plantaris muscle",
  "Muscle anatomy",
  "stretches the tendon like a spring.",
  "A frog in mid jump",
  "The legs unfold in a tenth of a second.",
  "Landing",
  "A wood frog lands on its forelimbs first.",
  "Tree frogs climb with sticky toe pads.",
  "Bullfrogs leap two metres.",
  "tadpoles",
  "Pond frogs call at night.",
  "River frogs call at dawn.",
]

const CJK = /[\u3000-\u9FFF\uFF00-\uFFEF]/

function toChinese(source: string): string {
  // No element comes back for the one sent, so translationOnly cannot put this translation
  // into the paragraph's own text nodes: it displaces them with a wrapper.
  if (source.includes("<b>tadpoles</b>")) return "先阅读蝌蚪的部分。"
  return [...TRANSLATIONS, ...ATTRIBUTE_TRANSLATIONS].reduce(
    (text, [english, chinese]) => text.replaceAll(english, chinese),
    source,
  )
}

function mountArticle(): void {
  document.title = TITLE
  document.body.innerHTML = `
    <article>
      <h1>${TITLE}</h1>
      <p id="plain">Frogs store energy in their tendons before a jump.</p>
      <p>Its <a href="https://example.com/plantaris" title="Muscle anatomy">plantaris muscle</a> stretches the tendon like a spring.</p>
      <p><img src="https://example.com/frog.png" alt="A frog in mid jump"> The legs unfold in a tenth of a second.</p>
      <h2>Landing</h2>
      <p id="rendered"></p>
      <ul>
        <li>Tree frogs climb with sticky toe pads.</li>
        <li>Bullfrogs leap two metres.</li>
      </ul>
      <p>Read about <b>tadpoles</b> first.</p>
      <div style="white-space: pre-wrap">Pond frogs call at night.\n\nRiver frogs call at dawn.</div>
    </article>`
  // React renders `A wood frog lands on {limbs} first.` as three text nodes side by side.
  document.getElementById("rendered")!.append("A wood frog lands on ", "its forelimbs", " first.")
}

function countOf(piece: string, text: string): number {
  return text.split(piece).length - 1
}

/**
 * Runs the reader as the background injects it: a bundle of its own, so with its own copy
 * of every module it uses, and nothing of what page translation keeps in its modules. A
 * module mocked with `vi.mock` is not copied, so none the reader uses is mocked but its
 * logging setup.
 */
async function readPage(): Promise<ExtractedPage> {
  vi.resetModules()
  const { default: chatPageReader } = await import("../chat-page-reader")
  return (await chatPageReader.main()) as ExtractedPage
}

type Mode = "bilingual" | "translationOnly"

/** Starts page translation in `mode`, and waits until every translation but `pending` is on the page. */
async function translatePage(mode: Mode, pending: string[] = []): Promise<PageTranslationManager> {
  mockGetLocalConfig.mockResolvedValue({
    ...DEFAULT_CONFIG,
    pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode },
  })
  const shown = TRANSLATIONS.filter(([english]) => !pending.includes(english))
  const manager = new PageTranslationManager()
  await manager.start()
  await vi.waitFor(() => {
    for (const [, chinese] of shown) expect(document.body.textContent).toContain(chinese)
    expect(document.querySelectorAll(`.${SPINNER_CLASS}`)).toHaveLength(pending.length)
    expect(document.title).toBe(toChinese(TITLE))
  })
  return manager
}

describe("the chat page reader", () => {
  const restoreSource = vi.fn<typeof restoreSourceInCopy>(restoreSourceInCopy)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver)
    delete window.__READ_FROG_TRANSLATED_DOCUMENT_TITLE__
    mountArticle()
    // As the content runtime's host part leaves it (bootstrapHostContent).
    window.__READ_FROG_RESTORE_SOURCE_IN_COPY__ = restoreSource

    mockSendMessage.mockResolvedValue(undefined)
    mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
    mockTranslateTextForPageTitle.mockImplementation(async (title: string) => toChinese(title))
    mockValidateTranslationConfigAndToast.mockReturnValue(true)
  })

  it("reads a page nothing has translated as it stands", async () => {
    const page = await readPage()

    expect(page).toEqual({
      title: TITLE,
      url: window.location.href,
      markdown: await extractPageMarkdown(PAGE_MAX_CHARS),
    })
    for (const original of ORIGINALS) expect(countOf(original, page.markdown)).toBe(1)
    expect(restoreSource).not.toHaveBeenCalled()
  })

  for (const { mode, showsOriginal } of [
    { mode: "bilingual", showsOriginal: true },
    { mode: "translationOnly", showsOriginal: false },
  ] satisfies { mode: Mode; showsOriginal: boolean }[]) {
    describe(`on a page translated in ${mode} mode`, () => {
      it("reads what the page read before it was translated, each paragraph once", async () => {
        const untranslated = await readPage()
        const manager = await translatePage(mode)
        try {
          // What the reader got when it read the page as it stands: every paragraph a
          // second time in the user's language, or in that language alone.
          const asShown = await extractPageMarkdown(PAGE_MAX_CHARS)
          expect(asShown).toContain("青蛙在起跳前把能量储存在肌腱里。")
          expect(asShown.includes("Frogs store energy in their tendons before a jump.")).toBe(
            showsOriginal,
          )

          const page = await readPage()

          expect(page).toEqual(untranslated)
          expect(page.markdown).not.toMatch(CJK)
          for (const original of ORIGINALS) expect(countOf(original, page.markdown)).toBe(1)
          expect(estimateTokens(page.markdown)).toBe(estimateTokens(untranslated.markdown))
        } finally {
          manager.stop()
        }
      })

      it("finds a word of the page's own language, and none of the translation's", async () => {
        const manager = await translatePage(mode)
        try {
          const page = await readPage()

          const found = renderPageRead(page, { find: "tendons" }).text
          expect(found).toContain("1 passage matches.")
          expect(found).toContain("Frogs store energy in their tendons before a jump.")
          expect(renderPageRead(page, { find: "肌腱" }).text).toContain(
            "Nothing on the page matches those words.",
          )
        } finally {
          manager.stop()
        }
      })

      it("reads a paragraph whose translation is still on its way", async () => {
        const untranslated = await readPage()
        const pending = "Frogs store energy in their tendons before a jump."
        mockTranslateTextForPage.mockImplementation((source: string) =>
          source === pending ? new Promise<string>(() => {}) : Promise.resolve(toChinese(source)),
        )
        const manager = await translatePage(mode, [pending])
        try {
          expect(await readPage()).toEqual(untranslated)
        } finally {
          manager.stop()
        }
      })

      it("leaves the page showing its translation, and the translation able to go", async () => {
        const manager = await translatePage(mode)
        try {
          const shown = document.documentElement.outerHTML
          await readPage()
          expect(document.documentElement.outerHTML).toBe(shown)
        } finally {
          manager.stop()
        }

        expect(document.body.textContent).not.toMatch(CJK)
        expect(document.getElementById("plain")!.textContent).toBe(
          "Frogs store energy in their tendons before a jump.",
        )
        expect(document.querySelector("b")!.parentElement!.textContent).toBe(
          "Read about tadpoles first.",
        )
      })
    })
  }

  it("takes bilingual translations out with no content runtime to ask", async () => {
    const untranslated = await readPage()
    const manager = await translatePage("bilingual")
    try {
      // A page translated by a version from before this one has the wrappers and no restore.
      delete window.__READ_FROG_RESTORE_SOURCE_IN_COPY__

      expect(await readPage()).toEqual(untranslated)
    } finally {
      manager.stop()
    }
  })

  // After an extension update the tab still shows what the old content runtime translated,
  // and a script injected into it runs in a new world: it finds no restore, or the restore
  // of a runtime started since, which has none of the old one's records.
  describe("on a page a content runtime that is gone translated in translationOnly mode", () => {
    const pending = "Bullfrogs leap two metres."

    it.each([
      [
        "with no restore to call",
        async () => {
          delete window.__READ_FROG_RESTORE_SOURCE_IN_COPY__
        },
      ],
      [
        "with the restore of a runtime started since",
        async () => {
          vi.resetModules()
          const started = await import("@/utils/host/translate/dom/translation-cleanup")
          window.__READ_FROG_RESTORE_SOURCE_IN_COPY__ = started.restoreSourceInCopy
        },
      ],
    ])("reads the translation of a paragraph whose own text is gone, %s", async (_name, lose) => {
      mockTranslateTextForPage.mockImplementation((source: string) =>
        source === pending ? new Promise<string>(() => {}) : Promise.resolve(toChinese(source)),
      )
      const manager = await translatePage("translationOnly", [pending])
      try {
        await lose()

        const { markdown } = await readPage()

        // Its nodes left the page for a wrapper: the translation is all there is of it.
        expect(countOf("先阅读蝌蚪的部分。", markdown)).toBe(1)
        // Written into the paragraph's own text, which nothing here can write back.
        expect(countOf("青蛙在起跳前把能量储存在肌腱里。", markdown)).toBe(1)
        // Still waiting: the page has its own text, and the wrapper only a spinner.
        expect(countOf(pending, markdown)).toBe(1)
      } finally {
        manager.stop()
      }
    })
  })

  it("reads the number the site has written since, in a translation that took it in", async () => {
    mockTranslateTextForPage.mockImplementation(async (source: string) =>
      source
        .replace("The pond holds ", "池塘里有")
        .replace(" frogs this spring.", "只青蛙（今年春天）。"),
    )
    document.body.innerHTML = `<article><p id="count">The pond holds 1,204 frogs this spring.</p></article>`
    const count = document.getElementById("count")!
    const text = count.firstChild as Text
    const shows = (frogs: string) => () =>
      expect(count.textContent).toBe(`池塘里有${frogs}只青蛙（今年春天）。`)
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
    })
    const manager = new PageTranslationManager()
    await manager.start()
    await vi.waitFor(shows("1,204"))
    try {
      // The first four changes go to the provider. Past that cap for numbers alone, the new
      // number is written into the translation, and no request holds what the site wrote.
      for (const frogs of ["1,311", "1,407", "1,512", "1,618", "1,733"]) {
        text.nodeValue = `The pond holds ${frogs} frogs this spring.`
        await vi.waitFor(shows(frogs))
        await new Promise((resolve) => setTimeout(resolve, 60))
      }
      expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)

      expect((await readPage()).markdown).toBe("The pond holds 1,733 frogs this spring.")
    } finally {
      manager.stop()
    }
  })
})

// On the ebook reader's page the background runs the reader in every frame, and the book is
// in frames of the page: a blob: document for each section the reader renders.
describe("the chat page reader in a frame", () => {
  const CHAPTER = "2 • The Lighthouse Method"

  beforeEach(() => {
    vi.spyOn(window, "parent", "get").mockReturnValue({} as Window)
    document.title = ""
    document.body.innerHTML = `
      <section>
        <h1>${CHAPTER}</h1>
        <p>With so many ways to reach readers, choosing where to start is the hardest part.</p>
        <p>A lighthouse does not try to light the whole sea. It sends one strong beam at a time.</p>
      </section>`
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.documentElement.removeAttribute(EBOOK_SECTION_DOCUMENT_ATTRIBUTE)
  })

  // Sigil's template and many hand-made books leave a section's <title> empty. The parser then
  // takes the chapter's heading for the title and leaves it out of the text.
  it.each([[""], ["-"], [CHAPTER]])(
    "reads a book section under its chapter's name when its <title> is %j",
    async (title) => {
      document.documentElement.setAttribute(EBOOK_SECTION_DOCUMENT_ATTRIBUTE, "")
      document.title = title

      const page = await readPage()

      expect(page.title).toBe(CHAPTER)
      expect(page.markdown).toContain("A lighthouse does not try to light the whole sea.")
    },
  )

  it("keeps a book's name as the title of a section whose heading is its chapter's", async () => {
    document.documentElement.setAttribute(EBOOK_SECTION_DOCUMENT_ATTRIBUTE, "")
    document.title = "Harbor Lights"

    const page = await readPage()

    expect(page.title).toBe("Harbor Lights")
    expect(page.markdown).toContain(CHAPTER)
  })

  it("reads nothing in a frame that is not a book section", async () => {
    expect(await readPage()).toBeNull()
  })
})
