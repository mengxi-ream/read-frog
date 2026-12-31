// @vitest-environment jsdom
import type { VocabEvent, VocabJudgeBlock, VocabJudgeOutput } from "@read-frog/api-contract"
import type { DifficultWordsScannerHost } from "../scanner"
import type { DifficultWordsFailure, DifficultWordsJudgeResponse } from "../types"
import { VOCAB_JUDGE_MAX_TEXT_LENGTH, VOCAB_WORD_MAX_LENGTH } from "@read-frog/api-contract"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { BlockDiscovery } from "../blocks"
import { DifficultWordsScanner } from "../scanner"

const viewport = vi.hoisted(() => ({
  /**
   * What shows of the document, as in a frame, or `null`, nothing; unset, the
   * whole window, as in the top one.
   */
  shown: undefined as
    | { left: number; top: number; right: number; bottom: number }
    | null
    | undefined,
}))

// The sheet is adopted into the document, which jsdom cannot do.
vi.mock("../styles", () => ({
  ensureDifficultWordsDocumentStyles: vi.fn<() => void>(),
  removeDifficultWordsDocumentStyles: vi.fn<() => void>(),
}))
vi.mock("../viewport", () => ({
  visibleViewport: () =>
    viewport.shown === undefined
      ? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
      : viewport.shown,
}))

class FakeIntersectionObserver {
  static latest: FakeIntersectionObserver | null = null
  readonly observed = new Set<Element>()

  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit,
  ) {
    FakeIntersectionObserver.latest = this
  }

  observe(element: Element) {
    this.observed.add(element)
  }

  unobserve(element: Element) {
    this.observed.delete(element)
  }

  disconnect() {
    this.observed.clear()
  }

  takeRecords() {
    return []
  }

  /** Brings `elements` within a screen of the viewport, or takes them away. */
  fire(elements: Element[], isIntersecting = true) {
    this.callback(
      elements.map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry),
      this as unknown as IntersectionObserver,
    )
  }
}

class FakeHighlight {
  priority = 0
  readonly ranges = new Set<AbstractRange>()

  add(range: AbstractRange) {
    this.ranges.add(range)
    return this
  }

  delete(range: AbstractRange) {
    return this.ranges.delete(range)
  }

  clear() {
    this.ranges.clear()
  }
}

const registry = new Map<string, FakeHighlight>()

/** The words painted in a highlight, in the order they were added. */
function painted(name = "read-frog-hard") {
  return [...(registry.get(name)?.ranges ?? [])].map((range) => (range as Range).toString())
}

function $(selector: string) {
  return document.querySelector(selector)!
}

type Judge = (
  blocks: VocabJudgeBlock[],
  events?: VocabEvent[],
) => DifficultWordsJudgeResponse | Promise<DifficultWordsJudgeResponse>

function createHost(judge: Judge) {
  return {
    judge: vi.fn<DifficultWordsScannerHost["judge"]>(async (blocks, events) =>
      judge(blocks, events),
    ),
    record: vi.fn<DifficultWordsScannerHost["record"]>(),
    onNeedsLevel: vi.fn<DifficultWordsScannerHost["onNeedsLevel"]>(),
    onFailure: vi.fn<DifficultWordsScannerHost["onFailure"]>(),
    onRecovered: vi.fn<DifficultWordsScannerHost["onRecovered"]>(),
    onMarksChange: vi.fn<DifficultWordsScannerHost["onMarksChange"]>(),
    seen: vi.fn<DifficultWordsScannerHost["seen"]>(),
    onEmpty: vi.fn<DifficultWordsScannerHost["onEmpty"]>(),
    onAsks: vi.fn<DifficultWordsScannerHost["onAsks"]>(),
  } satisfies DifficultWordsScannerHost
}

function answer(
  blocks: VocabJudgeOutput["blocks"],
  needsLevel: VocabJudgeOutput["needsLevel"] = [],
): DifficultWordsJudgeResponse {
  return { ok: true, output: { acked: [], blocks, needsLevel } }
}

/** The words of `text` among `wanted`, each once with every place it starts, as the server gives them. */
function findWords(text: string, wanted: string[]) {
  const found = new Map<string, number[]>()
  for (const match of text.matchAll(/\p{L}+/gu)) {
    if (!wanted.includes(match[0].toLowerCase())) continue
    found.set(match[0], [...(found.get(match[0]) ?? []), match.index])
  }
  return [...found].map(([w, at]) => ({ w, lemma: w.toLowerCase(), at }))
}

/** Judges every block as English, marking the words of `hard` where they are in the text sent. */
function judgeHard(hard: string[], v: number | (() => number) = 1): Judge {
  return (blocks) =>
    answer(
      blocks.map((block) => ({
        id: block.id,
        lang: "en",
        v: typeof v === "function" ? v() : v,
        hard: findWords(block.text, hard),
      })),
    )
}

/** Judges every block as English, marking none and picking the words of `asked` to ask about. */
function judgeAsking(asked: string[], p = 0.5): Judge {
  return (blocks) =>
    answer(
      blocks.map((block) => ({
        id: block.id,
        lang: "en",
        v: 1,
        hard: [],
        ask: findWords(block.text, asked).map((word) => ({ ...word, p })),
      })),
    )
}

function failing(failure: Extract<DifficultWordsJudgeResponse, { ok: false }>["failure"]): Judge {
  return () => ({ ok: false, failure })
}

function sentIds(host: ReturnType<typeof createHost>, call: number) {
  return host.judge.mock.calls[call]![0].map((block) => block.id)
}

async function startScanner(host: DifficultWordsScannerHost) {
  const scanner = new DifficultWordsScanner(host)
  scanner.start()
  // Paragraphs are found in idle time.
  await vi.advanceTimersByTimeAsync(50)
  return { scanner, observer: FakeIntersectionObserver.latest! }
}

/** Past the short wait that gathers paragraphs coming near into one request. */
async function flush() {
  await vi.advanceTimersByTimeAsync(100)
}

/** Runs what was set for "now": a timer set to 0 while timers run comes due a millisecond later. */
async function settle() {
  await vi.advanceTimersByTimeAsync(1)
}

const PARAGRAPH = "The ubiquitous cat sat on the ubiquitous mat."

const KNOWN: VocabEvent = {
  id: "0190f5c6-2d0c-7000-8000-000000000001",
  lang: "en",
  kind: "known",
  word: "ubiquitous",
  at: "2026-11-03T00:00:00.000Z",
}

/** Puts `element` on screen, as far as the scanner can tell. */
function onScreen(element: Element) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    top: 0,
    bottom: 20,
    left: 0,
    right: 100,
    width: 100,
    height: 20,
  } as DOMRect)
}

/** Takes `element` off screen, below the viewport. */
function offScreen(element: Element) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    top: 2000,
    bottom: 2020,
    left: 0,
    right: 100,
    width: 100,
    height: 20,
  } as DOMRect)
}

/** The text of `element` from `start` to `end`, as a selection would be. */
function rangeIn(element: Element, start: number, end: number) {
  const range = document.createRange()
  range.setStart(element.firstChild!, start)
  range.setEnd(element.firstChild!, end)
  return range
}

/** A promise held until `release` is called. */
function hold() {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  return { held, release }
}

let scanner: DifficultWordsScanner | null = null
let page = 0

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  vi.stubGlobal("Highlight", FakeHighlight)
  vi.stubGlobal("CSS", { highlights: registry })
  // jsdom lays nothing out and gives ranges no rect: a word is where its paragraph is.
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value(this: Range) {
      return (this.startContainer.parentElement ?? document.body).getBoundingClientRect()
    },
  })
  // A page of its own for each test: the words seen are counted once a page.
  page += 1
  history.replaceState(null, "", `/page-${page}`)
})

afterEach(() => {
  scanner?.dispose()
  scanner = null
  viewport.shown = undefined
  registry.clear()
  document.body.replaceChildren()
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("DifficultWordsScanner", () => {
  it("sends the paragraphs coming near the viewport and marks the hard words in them", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">Far below.</p>`
    const host = createHost(judgeHard(["ubiquitous"]))
    const started = await startScanner(host)
    scanner = started.scanner
    expect(started.observer.observed).toEqual(new Set([$("#a"), $("#b")]))

    started.observer.fire([$("#a")])
    await flush()

    expect(host.judge).toHaveBeenCalledTimes(1)
    expect(host.judge.mock.calls[0]![0]).toEqual([
      { id: "b1", text: PARAGRAPH, group: expect.any(String) },
    ])
    expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
    expect(scanner.count).toBe(1)
    expect(host.onMarksChange).toHaveBeenCalled()
  })

  it("judges a screen ahead of the viewport, and of the boxes the page scrolls when asked", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    scanner = new DifficultWordsScanner(createHost(judgeHard([])))
    expect(FakeIntersectionObserver.latest!.options).toEqual({ rootMargin: "100% 0px 100% 0px" })

    scanner.dispose()
    scanner = new DifficultWordsScanner(createHost(judgeHard([])), { scrollMargin: "100%" })
    expect(FakeIntersectionObserver.latest!.options).toEqual({
      rootMargin: "100% 0px 100% 0px",
      scrollMargin: "100%",
    })
  })

  it("tells the words marked, each once", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">An ephemeral, ubiquitous mat.</p>`
    const started = await startScanner(createHost(judgeHard(["ubiquitous", "ephemeral"])))
    scanner = started.scanner
    started.observer.fire([$("#a"), $("#b")])
    await flush()

    expect(scanner.markedLemmas().sort()).toEqual(["en\u0000ephemeral", "en\u0000ubiquitous"])
    expect(scanner.count).toBe(2)
  })

  it("cuts a long paragraph to the limit without splitting an emoji", async () => {
    const before = "a".repeat(VOCAB_JUDGE_MAX_TEXT_LENGTH - 1)
    document.body.innerHTML = `<p id="a">${before}😀 tail</p>`
    const host = createHost(judgeHard([]))
    const started = await startScanner(host)
    scanner = started.scanner

    started.observer.fire([$("#a")])
    await flush()

    expect(host.judge.mock.calls[0]![0]).toEqual([
      { id: "b1", text: before, group: expect.any(String) },
    ])
  })

  it("says so when the page has nothing to read", async () => {
    document.body.innerHTML = "<pre>const x = 1</pre><p> </p>"
    const host = createHost(judgeHard([]))
    scanner = (await startScanner(host)).scanner

    expect(host.onEmpty).toHaveBeenCalledTimes(1)
  })

  it("leaves a document it is told to skip unjudged, and judges what comes once that ends", async () => {
    // The ebook reader's page, around a book whose words are in frames of their own.
    let skipping = true
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const host = createHost(judgeHard(["ubiquitous"]))
    scanner = new DifficultWordsScanner(host, { skipDocument: () => skipping })
    scanner.start()
    await vi.advanceTimersByTimeAsync(50)
    const observer = FakeIntersectionObserver.latest!
    observer.fire([$("#a")])
    await flush()

    expect(host.judge).not.toHaveBeenCalled()
    expect(painted()).toEqual([])
    expect(host.onEmpty).not.toHaveBeenCalled()

    // The site's app went on to a page of its own, past the reader.
    skipping = false
    const next = document.createElement("p")
    next.id = "b"
    next.textContent = "A ubiquitous mat."
    document.body.append(next)
    await vi.advanceTimersByTimeAsync(100)
    observer.fire([$("#b")])
    await flush()

    expect(host.judge).toHaveBeenCalledTimes(1)
    expect(host.judge.mock.calls[0]![0]).toEqual([
      { id: "b2", text: "A ubiquitous mat.", group: expect.any(String) },
    ])
    expect(painted()).toEqual(["ubiquitous"])
  })

  it("does not call a document it skips empty", async () => {
    document.body.innerHTML = "<pre>const x = 1</pre>"
    const host = createHost(judgeHard([]))
    scanner = new DifficultWordsScanner(host, { skipDocument: () => true })
    scanner.start()
    await vi.advanceTimersByTimeAsync(50)

    expect(host.onEmpty).not.toHaveBeenCalled()
  })

  it("groups neighbouring paragraphs, for the short ones to be detected together, the nearest first", async () => {
    document.body.innerHTML = "<ul><li id='a'>One cat</li><li id='b'>Two dogs</li></ul>"
    const host = createHost(judgeHard([]))
    const started = await startScanner(host)
    scanner = started.scanner
    const rect = (top: number) => ({
      top,
      bottom: top + 20,
      left: 0,
      right: 100,
      width: 100,
      height: 20,
    })
    vi.spyOn($("#a"), "getBoundingClientRect").mockReturnValue(rect(2000) as DOMRect)
    vi.spyOn($("#b"), "getBoundingClientRect").mockReturnValue(rect(100) as DOMRect)

    started.observer.fire([$("#a"), $("#b")])
    await flush()

    const [sent] = host.judge.mock.calls[0]!
    expect(sent.map((block) => block.id)).toEqual(["b2", "b1"])
    expect(sent[0]!.group).toBeDefined()
    expect(sent[0]!.group).toBe(sent[1]!.group)
  })

  it("marks a word only where it really starts in the text sent", async () => {
    const text = "我们讨论了量子纠缠的问题，量子纠缠很难。"
    document.body.innerHTML = `<p id="a" lang="zh-CN">${text}</p>`
    const host = createHost((blocks) =>
      answer([
        {
          id: blocks[0]!.id,
          lang: "zh-Hans",
          v: 1,
          hard: [{ w: "量子纠缠", lemma: "量子纠缠", at: [5, 2, 13, 40] }],
        },
      ]),
    )
    const started = await startScanner(host)
    scanner = started.scanner

    started.observer.fire([$("#a")])
    await flush()

    expect(host.judge.mock.calls[0]![0]).toEqual([
      { id: "b1", text, hint: "zh-CN", group: expect.any(String) },
    ])
    expect(painted()).toEqual(["量子纠缠", "量子纠缠"])
    expect(scanner.languageAt($("#a").firstChild!)).toBe("zh-Hans")
  })

  it("unmarks a word the reader knows in every paragraph, and marks it again on undo", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">Ubiquitous mats everywhere around.</p>`
    const host = createHost(judgeHard(["ubiquitous"]))
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a"), $("#b")])
    await flush()
    expect(painted()).toHaveLength(3)

    scanner.hideLemma("en", "ubiquitous")

    expect(painted()).toEqual([])
    expect(scanner.count).toBe(0)

    scanner.showLemma("en", "ubiquitous")

    expect(painted()).toHaveLength(3)
  })

  it("keeps a known word unmarked when its paragraph is judged again", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const host = createHost(judgeHard(["ubiquitous", "cat"]))
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()
    scanner.hideLemma("en", "ubiquitous")

    $("#a").firstChild!.textContent = "A ubiquitous cat again."
    await vi.advanceTimersByTimeAsync(100)
    await flush()

    expect(host.judge).toHaveBeenCalledTimes(2)
    expect(painted()).toEqual(["cat"])
  })

  it("sends a paragraph again when its text changes, and repaints it without asking when only its nodes do", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const host = createHost(judgeHard(["ubiquitous", "dog"]))
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()

    ;($("#a").firstChild as Text).data = "The ubiquitous dog."
    await vi.advanceTimersByTimeAsync(100)
    await flush()

    expect(host.judge).toHaveBeenCalledTimes(2)
    expect(host.judge.mock.calls[1]![0]).toEqual([
      { id: "b1", text: "The ubiquitous dog.", group: expect.any(String) },
    ])
    expect(painted()).toEqual(["ubiquitous", "dog"])

    $("#a").replaceChildren("The ", "ubiquitous", " dog.")
    await vi.advanceTimersByTimeAsync(100)
    await flush()

    expect(host.judge).toHaveBeenCalledTimes(2)
    expect(painted()).toEqual(["ubiquitous", "dog"])
    const [range] = registry.get("read-frog-hard")!.ranges
    expect((range as Range).startContainer).toBe($("#a").childNodes[1])
  })

  it("sends again a paragraph that changed while it was being judged", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    let release!: () => void
    const first = new Promise<void>((resolve) => {
      release = resolve
    })
    const judge = judgeHard(["ubiquitous", "dog"])
    const host = createHost(async (blocks) => {
      if (host.judge.mock.calls.length === 1) await first
      return judge(blocks)
    })
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()

    $("#a").replaceChildren("The ubiquitous dog.")
    await vi.advanceTimersByTimeAsync(100)
    release()
    await vi.advanceTimersByTimeAsync(100)
    await flush()

    expect(host.judge).toHaveBeenCalledTimes(2)
    expect(host.judge.mock.calls[1]![0][0]!.text).toBe("The ubiquitous dog.")
    expect(painted()).toEqual(["ubiquitous", "dog"])
  })

  it("judges again the paragraphs judged with a threshold that has since moved", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">${PARAGRAPH}</p><p id="c">${PARAGRAPH}</p>`
    let version = 1
    const host = createHost(judgeHard(["ubiquitous"], () => version))
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a"), $("#b")])
    await flush()
    expect(sentIds(host, 0)).toEqual(["b1", "b2"])

    version = 2
    started.observer.fire([$("#c")])
    await flush()
    await settle()

    expect(sentIds(host, 1)).toEqual(["b3"])
    expect(sentIds(host, 2)).toEqual(["b1", "b2"])
    expect(host.judge).toHaveBeenCalledTimes(3)
  })

  describe("a newer threshold", () => {
    /** #a on screen and #b off it, both near and judged under version 1; #c far below. */
    async function judgedNear() {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">${PARAGRAPH}</p><p id="c">${PARAGRAPH}</p>`
      const version = { now: 1 }
      const host = createHost(judgeHard(["ubiquitous"], () => version.now))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a"), $("#b")])
      await flush()
      expect(sentIds(host, 0)).toEqual(["b1", "b2"])
      onScreen($("#a"))
      offScreen($("#b"))
      return { host, observer: started.observer, version }
    }

    /** Whether the page is hidden, as a tab in the background is. */
    function setHidden(hidden: boolean) {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue(hidden ? "hidden" : "visible")
      document.dispatchEvent(new Event("visibilitychange"))
    }

    it("found by another tab judges again the stale paragraphs near but off screen, and leaves those on screen until they come near again", async () => {
      const { host, observer, version } = await judgedNear()

      version.now = 2
      scanner!.noteVersions([{ lang: "en", v: 2 }])
      await settle()
      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(sentIds(host, 1)).toEqual(["b2"])
      expect(painted()).toEqual(["ubiquitous", "ubiquitous", "ubiquitous", "ubiquitous"])

      // The reader scrolls #a away and back: judged with the new threshold then.
      observer.fire([$("#a")], false)
      observer.fire([$("#a")])
      await flush()
      expect(sentIds(host, 2)).toEqual(["b1"])

      // Far below when the threshold moved, #c is judged as it comes near, as ever.
      observer.fire([$("#c")])
      await flush()
      expect(sentIds(host, 3)).toEqual(["b3"])
      expect(host.judge).toHaveBeenCalledTimes(4)
    })

    it("found by this page's own request leaves the paragraphs on screen as they are too", async () => {
      const { host, observer, version } = await judgedNear()

      version.now = 2
      observer.fire([$("#c")])
      await flush()
      await settle()

      expect(sentIds(host, 1)).toEqual(["b3"])
      expect(sentIds(host, 2)).toEqual(["b2"])
      expect(host.judge).toHaveBeenCalledTimes(3)
    })

    it("from another tab is ignored when not newer", async () => {
      const { host } = await judgedNear()

      scanner!.noteVersions([{ lang: "en", v: 1 }])
      scanner!.noteVersions([{ lang: "fr", v: 5 }])
      await settle()

      expect(host.judge).toHaveBeenCalledTimes(1)
    })

    it("judges again a paragraph whose answer came back with an older one, on screen too", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const slow = hold()
      const host = createHost(async (blocks) => {
        if (host.judge.mock.calls.length === 1) {
          await slow.held
          return judgeHard(["ubiquitous"], 1)(blocks)
        }
        return judgeHard(["ubiquitous"], 2)(blocks)
      })
      const started = await startScanner(host)
      scanner = started.scanner
      onScreen($("#a"))
      started.observer.fire([$("#a")])
      await flush()

      // Another tab's request moved the threshold while this one was out.
      scanner.noteVersions([{ lang: "en", v: 2 }])
      slow.release()
      await settle()
      await settle()

      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(sentIds(host, 1)).toEqual(["b1"])
    })

    it("from a level the reader picked judges again the paragraphs on screen too", async () => {
      const { host, version } = await judgedNear()

      version.now = 2
      scanner!.noteLevel("en", 2)
      await settle()

      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(sentIds(host, 1)).toEqual(["b1", "b2"])
    })

    it("from a level an answer already gave judges again what is older, on screen too", async () => {
      const { host, version } = await judgedNear()

      version.now = 2
      scanner!.noteVersions([{ lang: "en", v: 2 }])
      await settle()
      expect(sentIds(host, 1)).toEqual(["b2"])

      scanner!.noteLevel("en", 2)
      await settle()
      expect(sentIds(host, 2)).toEqual(["b1"])
      expect(host.judge).toHaveBeenCalledTimes(3)
    })

    it("waits for a hidden page to show before anything is judged again", async () => {
      const { host, version } = await judgedNear()
      setHidden(true)

      version.now = 3
      scanner!.noteVersions([{ lang: "en", v: 2 }])
      scanner!.noteVersions([{ lang: "en", v: 3 }])
      await vi.advanceTimersByTimeAsync(10_000)
      expect(host.judge).toHaveBeenCalledTimes(1)

      setHidden(false)
      await settle()
      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(sentIds(host, 1)).toEqual(["b2"])
    })

    it("from a level waits for a hidden page to show, then judges the paragraphs on screen too", async () => {
      const { host, version } = await judgedNear()
      setHidden(true)

      version.now = 2
      scanner!.noteLevel("en", 2)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(host.judge).toHaveBeenCalledTimes(1)

      setHidden(false)
      await settle()
      expect(sentIds(host, 1)).toEqual(["b1", "b2"])
    })
  })

  describe("another account", () => {
    it("takes every mark and version away, and judges afresh what is near, on screen too", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">${PARAGRAPH}</p><p id="c">${PARAGRAPH}</p>`
      let version = 40
      const host = createHost(judgeHard(["ubiquitous"], () => version))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a"), $("#b")])
      await flush()
      onScreen($("#a"))
      scanner.hideLemma("en", "mat")
      expect(painted()).toHaveLength(4)

      version = 1
      scanner.resetAccount()
      expect(painted()).toEqual([])
      expect(scanner.count).toBe(0)
      await settle()

      expect(sentIds(host, 1)).toEqual(["b1", "b2"])
      expect(painted()).toHaveLength(4)
      // Numbered from 1, the new account's threshold leaves nothing stale.
      started.observer.fire([$("#c")])
      await flush()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(sentIds(host, 2)).toEqual(["b3"])
      expect(host.judge).toHaveBeenCalledTimes(3)
    })

    it("drops an answer the old account's request brings after", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const old = hold()
      const host = createHost(async (blocks) => {
        if (host.judge.mock.calls.length === 1) {
          await old.held
          return judgeHard(["ubiquitous"], 40)(blocks)
        }
        return judgeHard(["cat"], 1)(blocks)
      })
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()

      scanner.resetAccount()
      old.release()
      await settle()
      await settle()

      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(painted()).toEqual(["cat"])
    })

    it("judges afresh past a daily limit or a rate limit the old account ran into", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const later = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString()
      let failure: DifficultWordsFailure | null = { kind: "dailyLimit", resetAt: later }
      const host = createHost((blocks) =>
        failure ? { ok: false, failure } : judgeHard(["ubiquitous"])(blocks),
      )
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      expect(host.onFailure).toHaveBeenCalledTimes(1)

      // Out of words for the day, hours from the reset: the new account is not.
      failure = null
      scanner.resetAccount()
      await settle()
      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(painted()).toEqual(["ubiquitous", "ubiquitous"])

      // A rate limit's wait, minutes long, holds nothing back either.
      failure = {
        kind: "rateLimited",
        resetAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      }
      scanner.resetAccount()
      await settle()
      expect(host.judge).toHaveBeenCalledTimes(3)
      failure = null
      scanner.resetAccount()
      await settle()
      expect(host.judge).toHaveBeenCalledTimes(4)
      expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
    })

    it("drops the failure and the level asked for in the old account's answer", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">${PARAGRAPH}</p>`
      const first = hold()
      const second = hold()
      const host = createHost(async (blocks) => {
        const call = host.judge.mock.calls.length
        if (call === 1) {
          await first.held
          return { ok: false, failure: { kind: "dailyLimit", resetAt: null } }
        }
        if (call === 2) {
          await second.held
          return answer([{ id: blocks[0]!.id, skip: "level" }], ["de"])
        }
        return judgeHard(["ubiquitous"])(blocks)
      })
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      started.observer.fire([$("#b")])
      await flush()
      expect(host.judge).toHaveBeenCalledTimes(2)

      scanner.resetAccount()
      first.release()
      second.release()
      await settle()
      await settle()

      expect(host.onFailure).not.toHaveBeenCalled()
      expect(host.onNeedsLevel).not.toHaveBeenCalled()
      expect(sentIds(host, 2)).toEqual(["b1", "b2"])
      expect(painted()).toHaveLength(4)
    })

    it("on a hidden page waits for it to show before judging afresh", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const host = createHost(judgeHard(["ubiquitous"]))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")

      scanner.resetAccount()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(painted()).toEqual([])
      expect(host.judge).toHaveBeenCalledTimes(1)

      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
      document.dispatchEvent(new Event("visibilitychange"))
      await settle()
      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
    })

    it("counts the words seen afresh", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const host = createHost(judgeHard(["ubiquitous"]))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      onScreen($("#a"))
      await vi.advanceTimersByTimeAsync(1_000)
      expect(host.seen).toHaveBeenCalledTimes(1)

      scanner.resetAccount()
      await settle()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(host.seen).toHaveBeenCalledTimes(2)
    })
  })

  it("takes a lower threshold from a newer answer, as after switching accounts, and judges again only what the old one judged", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">${PARAGRAPH}</p>`
    let version = 7
    const host = createHost(judgeHard(["ubiquitous"], () => version))
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()

    // Another account, whose threshold is numbered from 1.
    version = 1
    started.observer.fire([$("#b")])
    await flush()
    await vi.advanceTimersByTimeAsync(10_000)

    expect(sentIds(host, 1)).toEqual(["b2"])
    expect(sentIds(host, 2)).toEqual(["b1"])
    expect(host.judge).toHaveBeenCalledTimes(3)
  })

  it("judges a paragraph that keeps changing less and less often, and at once again after it is left alone", async () => {
    document.body.innerHTML = `<p id="a">The ubiquitous sale ends in 60 seconds.</p>`
    const host = createHost(judgeHard(["ubiquitous"]))
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()
    const text = $("#a").firstChild as Text
    const lastText = () => host.judge.mock.lastCall![0][0]!.text

    for (let left = 59; left > 0; left -= 1) {
      text.data = `The ubiquitous sale ends in ${left} seconds.`
      await vi.advanceTimersByTimeAsync(1_000)
    }
    // Once on coming near, at once on the first change, then 1, 2, 4, 8, 16
    // and 32 s after each send: not once a second.
    expect(host.judge).toHaveBeenCalledTimes(7)

    // The last change is not lost: it is judged when its wait is over.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(host.judge).toHaveBeenCalledTimes(8)
    expect(lastText()).toBe("The ubiquitous sale ends in 1 seconds.")
    expect(painted()).toEqual(["ubiquitous"])

    await vi.advanceTimersByTimeAsync(5 * 60_000)
    text.data = "The ubiquitous sale is over."
    await vi.advanceTimersByTimeAsync(100)
    await flush()
    expect(host.judge).toHaveBeenCalledTimes(9)
    expect(lastText()).toBe("The ubiquitous sale is over.")
  })

  it("sends the reader's records with the judged paragraphs on screen, or alone when there are none", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const host = createHost(judgeHard(["ubiquitous"]))
    const started = await startScanner(host)
    scanner = started.scanner
    const event: VocabEvent = {
      id: "0190f5c6-2d0c-7000-8000-000000000001",
      lang: "en",
      kind: "known",
      word: "ubiquitous",
      at: "2026-11-03T00:00:00.000Z",
    }

    scanner.refreshVisible([event])
    expect(host.record).toHaveBeenCalledWith([event])

    started.observer.fire([$("#a")])
    await flush()
    vi.spyOn($("#a"), "getBoundingClientRect").mockReturnValue({
      top: 0,
      bottom: 20,
      left: 0,
      right: 100,
      width: 100,
      height: 20,
    } as DOMRect)
    scanner.refreshVisible([event])
    await settle()

    expect(host.judge).toHaveBeenCalledTimes(2)
    expect(host.judge.mock.calls[1]).toEqual([[expect.objectContaining({ id: "b1" })], [event]])
    expect(host.record).toHaveBeenCalledTimes(1)
  })

  it("sends again, with the records, a paragraph on screen still on its way, and keeps only that answer", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const card = hold()
    const withWord = judgeHard(["ubiquitous"])
    const host = createHost(async (blocks) => {
      // The card's request, judged before the undo: it comes back last.
      if (host.judge.mock.calls.length === 2) {
        await card.held
        return judgeHard([])(blocks)
      }
      return withWord(blocks)
    })
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()
    onScreen($("#a"))
    const undo: VocabEvent = {
      id: "0190f5c6-2d0c-7000-8000-000000000002",
      lang: "en",
      kind: "undo",
      target: KNOWN.id,
      at: "2026-11-03T00:00:01.000Z",
    }

    scanner.refreshVisible([KNOWN])
    await settle()
    scanner.refreshVisible([undo])
    await settle()

    expect(host.judge).toHaveBeenCalledTimes(3)
    expect(host.judge.mock.calls[2]).toEqual([[expect.objectContaining({ id: "b1" })], [undo]])
    card.release()
    await settle()
    expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
  })

  it("sends an undo with the paragraphs whose answers came after the word was said known, on screen too", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">Ubiquitous cats everywhere.</p>`
    // As the server does: a word known is left out of the answers, until its undo.
    const known = new Set<string>()
    const judgeAll = judgeHard(["ubiquitous", "cat", "cats"])
    const host = createHost(async (blocks, events) => {
      if (events?.some((record) => record.kind === "undo")) known.delete("ubiquitous")
      const response = await judgeAll(blocks)
      if (!response.ok) return response
      for (const block of response.output.blocks) {
        if ("hard" in block) block.hard = block.hard.filter((word) => !known.has(word.lemma))
      }
      return response
    })
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()
    onScreen($("#a"))
    expect(painted().sort()).toEqual(["cat", "ubiquitous", "ubiquitous"])
    const undoOf = (target: VocabEvent, n: number): VocabEvent => ({
      id: `0190f5c6-2d0c-7000-8000-00000000001${n}`,
      lang: "en",
      kind: "undo",
      target: target.id,
      at: "2026-11-03T00:00:01.000Z",
    })

    // No answer came since: the undo is only recorded.
    scanner.hideLemma("en", "ubiquitous")
    scanner.showLemma("en", "ubiquitous", [undoOf(KNOWN, 1)])
    expect(host.record).toHaveBeenCalledWith([undoOf(KNOWN, 1)])
    expect(host.judge).toHaveBeenCalledTimes(1)
    expect(painted().sort()).toEqual(["cat", "ubiquitous", "ubiquitous"])

    // Said known again, and the record reaches the server with what comes near next.
    scanner.hideLemma("en", "ubiquitous")
    host.record.mockClear()
    known.add("ubiquitous")
    started.observer.fire([$("#b")])
    await flush()
    onScreen($("#b"))
    expect(painted()).toEqual(["cat", "cats"])

    scanner.showLemma("en", "ubiquitous", [undoOf(KNOWN, 2)])
    await settle()

    expect(host.judge).toHaveBeenCalledTimes(3)
    expect(host.judge.mock.calls[2]).toEqual([
      [expect.objectContaining({ id: "b2" })],
      [undoOf(KNOWN, 2)],
    ])
    expect(host.record).not.toHaveBeenCalled()
    expect(painted().sort()).toEqual(["Ubiquitous", "cat", "cats", "ubiquitous", "ubiquitous"])
  })

  it("sends an undo with the paragraphs nearest the screen first, and the rest once it is counted", async () => {
    const above = Array.from({ length: 25 }, (_, i) => `<p>Ubiquitous note ${i}.</p>`).join("")
    document.body.innerHTML = `${above}<p id="c">Ubiquitous on screen.</p>`
    // As the server does: a word known is left out of the answers, until its undo.
    const known = new Set(["ubiquitous"])
    const judgeAll = judgeHard(["ubiquitous"])
    const host = createHost(async (blocks, events) => {
      if (events?.some((record) => record.kind === "undo")) known.delete("ubiquitous")
      const response = await judgeAll(blocks)
      if (!response.ok) return response
      for (const block of response.output.blocks) {
        if ("hard" in block) block.hard = block.hard.filter((word) => !known.has(word.lemma))
      }
      return response
    })
    const started = await startScanner(host)
    scanner = started.scanner
    const paragraphs = [...document.querySelectorAll("p")]
    for (const paragraph of paragraphs) offScreen(paragraph)
    onScreen($("#c"))
    // Said known before any of them was judged.
    scanner.hideLemma("en", "ubiquitous")
    started.observer.fire(paragraphs)
    await flush()
    expect(host.judge).toHaveBeenCalledTimes(2)
    expect(painted()).toEqual([])
    const undo: VocabEvent = {
      id: "0190f5c6-2d0c-7000-8000-000000000021",
      lang: "en",
      kind: "undo",
      target: KNOWN.id,
      at: "2026-11-03T00:00:01.000Z",
    }

    scanner.showLemma("en", "ubiquitous", [undo])
    await settle()

    // One request holds 20: the one on screen goes first, though last on the page.
    expect(host.judge.mock.calls[2]![1]).toEqual([undo])
    expect(sentIds(host, 2)).toHaveLength(20)
    expect(sentIds(host, 2)[0]).toBe("b26")
    await settle()
    expect(host.judge).toHaveBeenCalledTimes(4)
    expect(host.judge.mock.calls[3]![1]).toBeUndefined()
    expect(sentIds(host, 3).sort()).toEqual(["b20", "b21", "b22", "b23", "b24", "b25"])
    expect(painted()).toHaveLength(26)
  })

  it("drops the answer for a paragraph the page removed while it was being judged", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const answerHeld = hold()
    const judge = judgeHard(["ubiquitous"])
    const host = createHost(async (blocks) => {
      await answerHeld.held
      return judge(blocks)
    })
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()

    $("#a").remove()
    await vi.advanceTimersByTimeAsync(100)
    answerHeld.release()
    await settle()

    expect(painted()).toEqual([])
    expect(scanner.count).toBe(0)
  })

  it("watches the paragraphs a page adds, not the elements they are added to", async () => {
    document.body.innerHTML = `<div id="feed"><p id="a">${PARAGRAPH}</p></div><p id="blank"> </p>`
    const host = createHost(judgeHard(["ubiquitous"]))
    const started = await startScanner(host)
    scanner = started.scanner
    expect(started.observer.observed).toEqual(new Set([$("#a")]))

    const item = document.createElement("p")
    item.id = "b"
    item.textContent = PARAGRAPH
    $("#feed").append(item)
    document.body.append(document.createElement("div"))
    ;($("#blank").firstChild as Text).data = PARAGRAPH
    await vi.advanceTimersByTimeAsync(100)

    expect(started.observer.observed).toEqual(new Set([$("#a"), $("#b"), $("#blank")]))
  })

  it("reads the new body a page swaps in to navigate, and lets go of the old one's marks", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const host = createHost(judgeHard(["ubiquitous", "dog"]))
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()
    expect(scanner.count).toBe(1)
    host.onMarksChange.mockClear()

    const next = document.createElement("body")
    next.innerHTML = `<p id="b">The ubiquitous dog.</p>`
    document.documentElement.replaceChild(next, document.body)
    await vi.advanceTimersByTimeAsync(100)

    expect(painted()).toEqual([])
    expect(scanner.count).toBe(0)
    expect(host.onMarksChange).toHaveBeenCalled()
    expect(started.observer.observed.has($("#b"))).toBe(true)

    started.observer.fire([$("#b")])
    await flush()
    expect(host.judge.mock.calls[1]![0][0]!.text).toBe("The ubiquitous dog.")
    expect(painted()).toEqual(["ubiquitous", "dog"])
  })

  it("asks for a level, and judges the paragraphs waiting for it once it is given", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    let hasLevel = false
    const judge = judgeHard(["ubiquitous"])
    const host = createHost((blocks) =>
      hasLevel ? judge(blocks) : answer([{ id: blocks[0]!.id, lang: "en", skip: "level" }], ["en"]),
    )
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()
    expect(host.onNeedsLevel).toHaveBeenCalledWith(["en"], expect.any(Number))
    expect(painted()).toEqual([])

    hasLevel = true
    scanner.retryLevel("en")
    await settle()

    expect(host.judge).toHaveBeenCalledTimes(2)
    expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
  })

  describe("a language the reader is not learning", () => {
    const skipping: Judge = (blocks) =>
      answer(blocks.map((block) => ({ id: block.id, lang: "en", skip: "not-learning" })))

    /** `#a` judged with its marks and a word to ask about, `#b` still far away. */
    async function startJudged(judge: Judge) {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">${PARAGRAPH}</p>`
      const host = createHost(judge)
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      return { host, marker: started.scanner, observer: started.observer }
    }

    const marking: Judge = (blocks) =>
      answer(
        blocks.map((block) => ({
          id: block.id,
          lang: "en",
          v: 1,
          hard: findWords(block.text, ["ubiquitous"]),
          ask: findWords(block.text, ["mat"]).map((word) => ({ ...word, p: 0.5 })),
        })),
      )

    it("loses its marks and the words to ask about at once, and has them back once taken back", async () => {
      const { host, marker } = await startJudged(marking)
      expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
      expect(marker.asks()).toHaveLength(1)

      host.onMarksChange.mockClear()
      marker.noteNotLearning("en")
      expect(painted()).toEqual([])
      expect(marker.count).toBe(0)
      expect(marker.asks()).toEqual([])
      expect(host.onMarksChange).toHaveBeenCalled()

      // A newer threshold is for the marks it no longer has.
      marker.noteLevel("en", 2)
      await flush()
      expect(host.judge).toHaveBeenCalledTimes(1)

      marker.retryLevel("en")
      await settle()
      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
    })

    it("stays without marks when the answer to a request sent before that brings some", async () => {
      const answerHeld = hold()
      const { host, marker } = await startJudged(async (blocks) => {
        await answerHeld.held
        return marking(blocks)
      })
      await vi.advanceTimersByTimeAsync(10)
      marker.noteNotLearning("en")
      answerHeld.release()
      await settle()
      expect(painted()).toEqual([])
      expect(marker.asks()).toEqual([])

      marker.retryLevel("en")
      await settle()
      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
    })

    it("is judged again when an answer still says so after it was taken back", async () => {
      const answerHeld = hold()
      let isLate = true
      const { host, marker } = await startJudged(async (blocks) => {
        if (!isLate) return marking(blocks)
        await answerHeld.held
        return skipping(blocks)
      })
      await vi.advanceTimersByTimeAsync(10)
      marker.retryLevel("en")
      isLate = false
      answerHeld.release()
      await flush()

      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
    })

    it("is found by an answer, as said on another device, for the paragraphs judged before too", async () => {
      let judge: Judge = marking
      const { host, marker, observer } = await startJudged((blocks) => judge(blocks))
      await vi.advanceTimersByTimeAsync(10)

      judge = skipping
      observer.fire([$("#b")])
      await flush()
      expect(painted()).toEqual([])
      expect(host.onNeedsLevel).not.toHaveBeenCalled()

      // Taken back there as well: `#a` goes again as `#c` comes back with its marks.
      judge = marking
      const c = document.createElement("p")
      c.id = "c"
      c.textContent = "An ubiquitous dog."
      document.body.append(c)
      await vi.advanceTimersByTimeAsync(100)
      observer.fire([c])
      await flush()
      await settle()
      expect(painted()).toHaveLength(5)
      expect(marker.count).toBe(1)
    })

    it("is not sent again and again when it is one this build does not know", async () => {
      const { host } = await startJudged((blocks) =>
        answer(blocks.map((block) => ({ id: block.id, lang: "hi", skip: "not-learning" }))),
      )
      await vi.advanceTimersByTimeAsync(5_000)
      expect(host.judge).toHaveBeenCalledTimes(1)
    })

    it.each([{ kind: "error" }, { kind: "offline" }] satisfies DifficultWordsFailure[])(
      "keeps no marks when a paragraph was being judged again and that fails: $kind",
      async (failure) => {
        const held = hold()
        let judge: Judge = marking
        const { host, marker } = await startJudged((blocks) => judge(blocks))
        judge = async (blocks) => {
          await held.held
          return failing(failure)(blocks)
        }
        marker.noteLevel("en", 2)
        await vi.advanceTimersByTimeAsync(100)
        expect(host.judge).toHaveBeenCalledTimes(2)
        expect(painted()).toEqual(["ubiquitous", "ubiquitous"])

        marker.noteNotLearning("en")
        expect(painted()).toEqual([])
        judge = skipping
        held.release()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(painted()).toEqual([])
        expect(marker.count).toBe(0)

        judge = marking
        marker.retryLevel("en")
        await settle()
        expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
      },
    )

    it.each([
      ["and answered, has its marks back", marking, ["ubiquitous", "ubiquitous"]],
      ["and refused again, is not sent without end", failing({ kind: "error" }), []],
    ] as const)(
      "taken back while a request was out that is refused, is sent once more: %s",
      async (_, next, marks) => {
        const held = hold()
        let judge: Judge = marking
        const { host, marker } = await startJudged((blocks) => judge(blocks))
        judge = async (blocks) => {
          await held.held
          return failing({ kind: "error" })(blocks)
        }
        marker.noteLevel("en", 2)
        await vi.advanceTimersByTimeAsync(100)
        marker.noteNotLearning("en")
        await vi.advanceTimersByTimeAsync(10)
        marker.retryLevel("en")

        judge = next
        held.release()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(host.judge).toHaveBeenCalledTimes(3)
        expect(painted()).toEqual(marks)
      },
    )

    it("is left alone by an answer that never came to the reader's languages", async () => {
      const { host, marker, observer } = await startJudged(marking)
      marker.noteNotLearning("en")
      host.judge.mockImplementation(async (blocks) =>
        answer(blocks.map((block) => ({ id: block.id, lang: "en", skip: "unsure" }))),
      )
      await vi.advanceTimersByTimeAsync(10)
      observer.fire([$("#b")])
      await vi.advanceTimersByTimeAsync(1_000)
      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(painted()).toEqual([])
    })
  })

  describe("when a request fails", () => {
    it("stops asking while signed out, and picks up again when resumed", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">${PARAGRAPH}</p>`
      let signedIn = false
      const judge = judgeHard(["ubiquitous"])
      const host = createHost((blocks) =>
        signedIn ? judge(blocks) : { ok: false, failure: { kind: "signedOut" } },
      )
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      expect(host.onFailure).toHaveBeenCalledWith({ kind: "signedOut" })

      started.observer.fire([$("#b")])
      await vi.advanceTimersByTimeAsync(60_000)
      expect(host.judge).toHaveBeenCalledTimes(1)

      signedIn = true
      scanner.resume()
      await settle()

      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(sentIds(host, 1)).toEqual(["b1", "b2"])
      expect(host.onRecovered).toHaveBeenCalledTimes(1)
    })

    it("asks nothing when halted from the start, as a section opened while signed out is, until resumed", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const host = createHost(judgeHard(["ubiquitous"]))
      scanner = new DifficultWordsScanner(host)
      scanner.halt({ kind: "signedOut" })
      scanner.start()
      await vi.advanceTimersByTimeAsync(50)
      FakeIntersectionObserver.latest!.fire([$("#a")])
      await vi.advanceTimersByTimeAsync(60_000)
      expect(host.judge).not.toHaveBeenCalled()

      scanner.resume()
      await settle()

      expect(host.judge).toHaveBeenCalledTimes(1)
      expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
    })

    it("tries again on its own when offline, waiting longer each time", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const host = createHost(failing({ kind: "offline" }))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      expect(host.judge).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1_999)
      expect(host.judge).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(host.judge).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(9_999)
      expect(host.judge).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(host.judge).toHaveBeenCalledTimes(3)
    })

    it("tries again at once when the connection comes back", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      let online = false
      const judge = judgeHard(["ubiquitous"])
      const host = createHost((blocks) =>
        online ? judge(blocks) : { ok: false, failure: { kind: "offline" } },
      )
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      expect(host.judge).toHaveBeenCalledTimes(1)

      online = true
      window.dispatchEvent(new Event("online"))
      await settle()

      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
    })

    it("reads again a paragraph that changed while a request for it failed", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const refused = hold()
      const judge = judgeHard(["ubiquitous", "dog"])
      const host = createHost(async (blocks) => {
        if (host.judge.mock.calls.length !== 2) return judge(blocks)
        await refused.held
        return { ok: false, failure: { kind: "error" } }
      })
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      onScreen($("#a"))
      scanner.refreshVisible([KNOWN])
      await settle()

      $("#a").replaceChildren("The ubiquitous dog.")
      await vi.advanceTimersByTimeAsync(100)
      refused.release()
      await vi.advanceTimersByTimeAsync(100)
      await flush()

      expect(host.judge).toHaveBeenCalledTimes(3)
      expect(host.judge.mock.calls[2]![0][0]!.text).toBe("The ubiquitous dog.")
      expect(painted()).toEqual(["ubiquitous", "dog"])
    })

    it("ends a wait for the connection once another request gets an answer", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">${PARAGRAPH}</p>`
      const first = hold()
      const second = hold()
      const judge = judgeHard(["ubiquitous"])
      const host = createHost(async (blocks) => {
        const call = host.judge.mock.calls.length
        if (call === 1) {
          await first.held
          return { ok: false, failure: { kind: "offline" } }
        }
        if (call === 2) await second.held
        return judge(blocks)
      })
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      started.observer.fire([$("#b")])
      await flush()
      expect(host.judge).toHaveBeenCalledTimes(2)

      first.release()
      await settle()
      second.release()
      await flush()

      expect(host.judge).toHaveBeenCalledTimes(3)
      expect(sentIds(host, 2)).toEqual(["b1"])
    })

    it("sends again, once it can, a changed paragraph whose new text did not go", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const judge = judgeHard(["ubiquitous", "dog"])
      const host = createHost((blocks) =>
        host.judge.mock.calls.length === 2
          ? { ok: false, failure: { kind: "offline" } }
          : judge(blocks),
      )
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()

      ;($("#a").firstChild as Text).data = "The ubiquitous dog."
      await vi.advanceTimersByTimeAsync(100)
      await flush()
      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(painted()).toEqual([])

      await vi.advanceTimersByTimeAsync(2_000)
      expect(host.judge).toHaveBeenCalledTimes(3)
      expect(painted()).toEqual(["ubiquitous", "dog"])
    })

    it("waits a while, not at once, for a reset time already past by this clock", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const past = () => new Date(Date.now() - 5_000).toISOString()
      const host = createHost(() =>
        host.judge.mock.calls.length === 1
          ? { ok: false, failure: { kind: "rateLimited", resetAt: past() } }
          : { ok: false, failure: { kind: "dailyLimit", resetAt: past() } },
      )
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()

      await vi.advanceTimersByTimeAsync(9_999)
      expect(host.judge).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(host.judge).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(9_999)
      expect(host.judge).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)
      await settle()
      expect(host.judge).toHaveBeenCalledTimes(3)
    })

    it("waits out a rate limit until the time the server gives", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      let limited = true
      const judge = judgeHard(["ubiquitous"])
      const host = createHost((blocks) => {
        if (!limited) return judge(blocks)
        limited = false
        return {
          ok: false,
          failure: { kind: "rateLimited", resetAt: new Date(Date.now() + 30_000).toISOString() },
        }
      })
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()

      await vi.advanceTimersByTimeAsync(29_000)
      expect(host.judge).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1_000)

      expect(host.judge).toHaveBeenCalledTimes(2)
      expect(painted()).toEqual(["ubiquitous", "ubiquitous"])
    })

    it("does not send again, until it changes, a paragraph the server refused", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const host = createHost(failing({ kind: "error" }))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()

      started.observer.fire([$("#a")], false)
      started.observer.fire([$("#a")])
      await vi.advanceTimersByTimeAsync(60_000)
      expect(host.judge).toHaveBeenCalledTimes(1)

      ;($("#a").firstChild as Text).data = "Something else entirely now."
      await vi.advanceTimersByTimeAsync(100)
      await flush()
      expect(host.judge).toHaveBeenCalledTimes(2)
    })

    it("picks up again when the daily limit resets, unless closed by then", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const host = createHost(() => ({
        ok: false,
        failure: { kind: "dailyLimit", resetAt: new Date(Date.now() + 60_000).toISOString() },
      }))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()

      await vi.advanceTimersByTimeAsync(59_000)
      expect(host.judge).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1_000)
      await settle()
      expect(host.judge).toHaveBeenCalledTimes(2)

      scanner.dispose()
      await vi.advanceTimersByTimeAsync(120_000)
      expect(host.judge).toHaveBeenCalledTimes(2)
    })
  })

  describe("the marked words the reader saw", () => {
    it("counts a word seen once it has been on screen for a second in all, and each lemma once a page", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">Ubiquitous mats everywhere around.</p>`
      const host = createHost(judgeHard(["ubiquitous"]))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a"), $("#b")])
      await flush()

      onScreen($("#a"))
      await vi.advanceTimersByTimeAsync(500)
      offScreen($("#a"))
      await vi.advanceTimersByTimeAsync(5_000)
      expect(host.seen).not.toHaveBeenCalled()

      onScreen($("#a"))
      await vi.advanceTimersByTimeAsync(500)
      expect(host.seen).toHaveBeenCalledTimes(1)
      expect(host.seen).toHaveBeenCalledWith([
        { lang: "en", v: 1, word: "ubiquitous", lemma: "ubiquitous" },
      ])

      // The same lemma in another paragraph, and marking switched off and on again.
      onScreen($("#b"))
      await vi.advanceTimersByTimeAsync(5_000)
      scanner.dispose()
      const again = await startScanner(host)
      scanner = again.scanner
      again.observer.fire([$("#a"), $("#b")])
      await flush()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(host.seen).toHaveBeenCalledTimes(1)
    })

    it("counts in a frame only the words that show of it, not the whole frame's", async () => {
      // A chapter laid out a page beside the other, the second one showing.
      viewport.shown = { left: 600, top: 0, right: 1200, bottom: 700 }
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p><p id="b">An ephemeral mat.</p>`
      const host = createHost(judgeHard(["ubiquitous", "ephemeral"]))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a"), $("#b")])
      await flush()
      onScreen($("#a"))
      vi.spyOn($("#b"), "getBoundingClientRect").mockReturnValue({
        top: 0,
        bottom: 20,
        left: 700,
        right: 800,
        width: 100,
        height: 20,
      } as DOMRect)

      await vi.advanceTimersByTimeAsync(1_500)

      expect(host.seen).toHaveBeenCalledTimes(1)
      expect(host.seen).toHaveBeenCalledWith([
        { lang: "en", v: 1, word: "ephemeral", lemma: "ephemeral" },
      ])
      // Out of sight, the frame shows nothing.
      viewport.shown = null
      await vi.advanceTimersByTimeAsync(5_000)
      expect(host.seen).toHaveBeenCalledTimes(1)
    })

    it("does not count the time the page is hidden", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const host = createHost(judgeHard(["ubiquitous"]))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()
      onScreen($("#a"))
      const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")

      await vi.advanceTimersByTimeAsync(10_000)
      expect(host.seen).not.toHaveBeenCalled()

      visibility.mockReturnValue("visible")
      await vi.advanceTimersByTimeAsync(1_000)
      expect(host.seen).toHaveBeenCalledTimes(1)
    })

    it("sends the words seen together, as on the page, with their lemma and the version that marked them", async () => {
      document.body.innerHTML =
        "<p id='a'>Ubiquitous cats sat on the mat.</p><p id='b'>Le chat omniprésent dort.</p>"
      const host = createHost((blocks) =>
        answer(
          blocks.map((block) =>
            block.text.startsWith("Le")
              ? { id: block.id, lang: "fr", v: 3, hard: findWords(block.text, ["omniprésent"]) }
              : {
                  id: block.id,
                  lang: "en",
                  v: 1,
                  hard: findWords(block.text, ["ubiquitous", "mat"]),
                },
          ),
        ),
      )
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a"), $("#b")])
      await flush()
      onScreen($("#a"))
      onScreen($("#b"))

      await vi.advanceTimersByTimeAsync(1_000)

      expect(host.seen).toHaveBeenCalledTimes(1)
      expect(host.seen).toHaveBeenCalledWith([
        { lang: "en", v: 1, word: "Ubiquitous", lemma: "ubiquitous" },
        { lang: "en", v: 1, word: "mat", lemma: "mat" },
        { lang: "fr", v: 3, word: "omniprésent", lemma: "omniprésent" },
      ])
    })

    it("finds the marked word a selection is, and counts one opened or said known at once", async () => {
      document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
      const host = createHost(judgeHard(["ubiquitous"]))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()

      expect(scanner.markForSelection(rangeIn($("#a"), 15, 18), "cat")).toBeNull()
      const mark = scanner.markForSelection(rangeIn($("#a"), 30, 40), "ubiquitous")
      expect(mark).toMatchObject({ word: "ubiquitous", lemma: "ubiquitous", lang: "en", v: 1 })
      expect(mark!.range.startOffset).toBe(30)

      scanner.noteSeen(mark!)
      scanner.noteSeen(mark!)
      expect(host.seen).toHaveBeenCalledTimes(1)
      expect(host.seen).toHaveBeenCalledWith([
        { lang: "en", v: 1, word: "ubiquitous", lemma: "ubiquitous" },
      ])

      // Another page: reported again, for the background to keep to once a day.
      history.replaceState(null, "", "/another-page")
      scanner.noteSeen(mark!)
      expect(host.seen).toHaveBeenCalledTimes(2)
    })
  })

  it("finds a mark again where a newer answer painted the same word, until it is unmarked", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const host = createHost(judgeHard(["ubiquitous"]))
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()
    const mark = scanner.markForSelection(rangeIn($("#a"), 30, 40), "ubiquitous")!
    expect(scanner.currentMark(mark)).toBe(mark)

    onScreen($("#a"))
    scanner.refreshVisible([KNOWN])
    await settle()

    expect(host.judge).toHaveBeenCalledTimes(2)
    expect(scanner.isMarked(mark)).toBe(false)
    const current = scanner.currentMark(mark)
    expect(current).not.toBe(mark)
    expect(current).toMatchObject({ word: "ubiquitous", lemma: "ubiquitous" })
    expect(current!.range.startOffset).toBe(30)

    scanner.hideLemma("en", "ubiquitous")
    expect(scanner.currentMark(mark)).toBeNull()
  })

  describe("the words picked to ask about", () => {
    const FAR = "Supplies began to dwindle. Nobody had kept a ledger of the coal."
    const NEAR = "The crews reached a tentative agreement, and the ledger was closed."

    it("keeps the ones an answer picks, each once with its sentence, the nearest first", async () => {
      document.body.innerHTML = `<p id="far">${FAR}</p><p id="near">${NEAR}</p>`
      offScreen($("#far"))
      onScreen($("#near"))
      const host = createHost(judgeAsking(["dwindle", "ledger", "tentative"], 0.25))
      const started = await startScanner(host)
      scanner = started.scanner
      expect(scanner.asks()).toEqual([])

      started.observer.fire([$("#far"), $("#near")])
      await flush()

      expect(host.onAsks).toHaveBeenCalledTimes(1)
      expect(scanner.asks()).toEqual([
        {
          lang: "en",
          word: "tentative",
          lemma: "tentative",
          p: 0.25,
          before: "The crews reached a ",
          after: " agreement, and the ledger was closed.",
        },
        // Picked in both paragraphs: asked once, where it is nearest.
        {
          lang: "en",
          word: "ledger",
          lemma: "ledger",
          p: 0.25,
          before: "The crews reached a tentative agreement, and the ",
          after: " was closed.",
        },
        {
          lang: "en",
          word: "dwindle",
          lemma: "dwindle",
          p: 0.25,
          before: "Supplies began to ",
          after: ".",
        },
      ])
    })

    it("puts the words of a paragraph hidden since it was judged last, after those on screen", async () => {
      // A tab panel closed, or a single-page app's previous view kept in the page: no box.
      document.body.innerHTML = `<p id="old" hidden>${FAR}</p><p id="near">${NEAR}</p>`
      onScreen($("#near"))
      const host = createHost(judgeAsking(["dwindle", "tentative"]))
      const started = await startScanner(host)
      scanner = started.scanner

      started.observer.fire([$("#old"), $("#near")])
      await flush()

      expect(scanner.asks().map((word) => word.word)).toEqual(["tentative", "dwindle"])
    })

    it("says nothing of an answer that picks none", async () => {
      document.body.innerHTML = `<p id="a">${NEAR}</p>`
      const host = createHost(judgeHard(["tentative"]))
      const started = await startScanner(host)
      scanner = started.scanner

      started.observer.fire([$("#a")])
      await flush()

      expect(host.onAsks).not.toHaveBeenCalled()
      expect(scanner.asks()).toEqual([])
    })

    it("leaves out a word said known since, and brings it back when that is undone", async () => {
      document.body.innerHTML = `<p id="a">${NEAR}</p>`
      const host = createHost(judgeAsking(["tentative", "ledger"]))
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()

      scanner.hideLemma("en", "tentative")
      expect(scanner.asks().map((word) => word.word)).toEqual(["ledger"])

      scanner.showLemma("en", "tentative")
      expect(scanner.asks().map((word) => word.word)).toEqual(["tentative", "ledger"])
    })

    it("drops the ones of a paragraph that changed, left the page, or was judged again without any", async () => {
      document.body.innerHTML = `<p id="a">${NEAR}</p><p id="b">${FAR}</p>`
      let asking = true
      const host = createHost((blocks) =>
        asking ? judgeAsking(["tentative", "dwindle"])(blocks) : judgeHard([])(blocks),
      )
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a"), $("#b")])
      await flush()
      expect(scanner.asks().map((word) => word.word)).toEqual(["tentative", "dwindle"])

      // The page no longer asks: an answer comes without words to ask about.
      asking = false
      $("#a").textContent = "The crews reached an agreement at last."
      $("#b").remove()
      await vi.advanceTimersByTimeAsync(300)

      expect(scanner.asks()).toEqual([])
    })

    it("leaves out a word too long for its answer to be recorded, and one not where the answer says", async () => {
      const long = "a".repeat(VOCAB_WORD_MAX_LENGTH + 1)
      document.body.innerHTML = `<p id="a">A ${long} and a tentative plan.</p>`
      const host = createHost((blocks) =>
        answer(
          blocks.map((block) => ({
            id: block.id,
            lang: "en" as const,
            v: 1,
            hard: [],
            ask: [
              { w: long, lemma: long, at: [2], p: 0.5 },
              { w: "plan", lemma: "plan", at: [3], p: 0.5 },
              {
                w: "tentative",
                lemma: "tentative",
                at: [0, block.text.indexOf("tentative")],
                p: 0.5,
              },
            ],
          })),
        ),
      )
      const started = await startScanner(host)
      scanner = started.scanner
      started.observer.fire([$("#a")])
      await flush()

      expect(scanner.asks().map((word) => word.word)).toEqual(["tentative"])
    })
  })

  it("does not send a paragraph that went out of range before it was sent", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const host = createHost(judgeHard(["ubiquitous"]))
    const started = await startScanner(host)
    scanner = started.scanner

    started.observer.fire([$("#a")])
    started.observer.fire([$("#a")], false)
    await flush()
    expect(host.judge).not.toHaveBeenCalled()

    started.observer.fire([$("#a")])
    await flush()
    expect(host.judge).toHaveBeenCalledTimes(1)
  })

  it("stops its first walk of the page when a new body is swapped in, and reads the new one", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const run = vi.spyOn(BlockDiscovery.prototype, "run")
    const host = createHost(judgeHard(["ubiquitous"]))
    scanner = new DifficultWordsScanner(host)
    scanner.start()

    const next = document.createElement("body")
    next.innerHTML = `<p id="b">${PARAGRAPH}</p>`
    document.documentElement.replaceChild(next, document.body)
    await vi.advanceTimersByTimeAsync(100)

    expect(run).not.toHaveBeenCalled()
    expect(FakeIntersectionObserver.latest!.observed.has($("#b"))).toBe(true)
    expect(host.onEmpty).not.toHaveBeenCalled()
  })

  it("takes its marks and highlights away when disposed", async () => {
    document.body.innerHTML = `<p id="a">${PARAGRAPH}</p>`
    const host = createHost(judgeHard(["ubiquitous"]))
    const started = await startScanner(host)
    scanner = started.scanner
    started.observer.fire([$("#a")])
    await flush()
    expect(registry.size).toBeGreaterThan(0)

    scanner.dispose()

    expect(registry.size).toBe(0)
    expect(started.observer.observed.size).toBe(0)
  })
})
