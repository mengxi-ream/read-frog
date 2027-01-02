// @vitest-environment jsdom
import type { VocabEvent, VocabLang } from "@read-frog/api-contract"
import type { LanguageTag } from "@read-frog/definitions"
import type { Mock } from "vitest"
import type { SelectionSession } from "../../selection-toolbar/atoms"
import type { Config } from "@/types/config/config"
import type {
  DifficultWordsFrameCommand,
  FrameActivity,
  FrameMark,
} from "@/utils/difficult-words/frames"
import type {
  DifficultWordMark,
  DifficultWordsScannerHost,
  DifficultWordsScannerOptions,
} from "@/utils/difficult-words/scanner"
import type { DifficultWordAsk, DifficultWordSeen } from "@/utils/difficult-words/types"
import { ORPCError } from "@orpc/client"
import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from "vitest"
import { DIFFICULT_WORD_HOVER_ATTRIBUTE } from "@/utils/difficult-words/styles"
import { layoutQueries, vocabProfilesQuery } from "@/utils/layout-calls/queries"
import { DifficultWordsSession } from "../session"

interface Toast {
  title?: string
  actionProps?: { onClick: () => void }
}

/** What the tests look at of the scanner the session made. */
interface FakeScanner {
  hideLemma: Mock<(lang: string, lemma: string) => void>
  showLemma: Mock<(lang: string, lemma: string, events?: VocabEvent[]) => void>
  refreshVisible: Mock<(events: VocabEvent[]) => void>
  retryLevel: Mock<(lang: string) => void>
  noteVersions: Mock<(versions: Array<{ lang: string; v: number }>) => void>
  noteLevel: Mock<(lang: string, v: number) => void>
  noteNotLearning: Mock<(lang: string) => void>
  resetAccount: Mock<() => void>
  noteSeen: Mock<(mark: DifficultWordMark) => void>
  markForSelection: Mock<(range: Range, word: string) => DifficultWordMark | null>
  languageAt: Mock<(node: Node) => VocabLang | null>
  currentMark: Mock<(mark: DifficultWordMark) => DifficultWordMark | null>
  markedLemmas: Mock<() => string[]>
}

const mocks = vi.hoisted(() => ({
  isAnnotated: false,
  sendMessage: vi.fn<(...args: any[]) => Promise<unknown>>(() => Promise.resolve()),
  setLevel: vi.fn<(input: { lang: string }) => Promise<unknown>>(async ({ lang }) => ({
    lang,
    level: "B1",
    thresholdRank: 5000,
    v: 7,
  })),
  setSkipped: vi.fn<(input: { lang: string; skipped: boolean }) => Promise<unknown>>(async () => ({
    skipped: [],
  })),
  toastAdd: vi.fn<(toast: Toast) => string>(() => "toast"),
  host: null as DifficultWordsScannerHost | null,
  scanner: null as FakeScanner | null,
  markAt: null as unknown,
  /** The words the server picked to ask about, as the scanner has them. */
  asks: [] as DifficultWordAsk[],
  scannerOptions: null as DifficultWordsScannerOptions | null,
  /** The book open, when the page is the ebook reader's. */
  readerBookId: null as string | null,
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/utils/orpc/client", async () => ({
  orpc: (await import("@/utils/layout-calls/__tests__/query-keys")).LAYOUT_QUERY_ORPC,
  orpcClient: { vocab: { setLevel: mocks.setLevel, setSkipped: mocks.setSkipped } },
}))
vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: mocks.toastAdd, close: vi.fn<(id: string) => void>() },
}))
vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))
vi.mock("@/utils/error-action", () => ({ logInUrl: () => "https://example.com/log-in" }))
vi.mock("@/components/ui/selection-popover/inline-error", () => ({
  createSelectionToolbarPrecheckError: () => ({ description: "unavailable" }),
}))
vi.mock("@/utils/annotate", () => ({
  peekAnnotationController: () => ({ isAnnotated: () => mocks.isAnnotated }),
}))
vi.mock("@/utils/custom-actions", () => ({
  resolveDifficultWordLookupAction: () => ({ id: "dictionary", enabled: true }),
}))
vi.mock("@/utils/ebook-section", () => ({ getEbookReaderBookId: () => mocks.readerBookId }))
vi.mock("@/utils/difficult-words/scanner", () => ({
  DifficultWordsScanner: class {
    count = 0
    markedLemmas = vi.fn<() => string[]>(() => [])
    start = vi.fn<() => void>()
    dispose = vi.fn<() => void>()
    resume = vi.fn<() => void>()
    setHover = vi.fn<(mark: unknown) => void>()
    hideLemma = vi.fn<(lang: string, lemma: string) => void>()
    // As with no answer since the word was said known: the records are only recorded.
    showLemma = vi.fn<(lang: string, lemma: string, events?: VocabEvent[]) => void>(
      (_lang, _lemma, events = []) => {
        if (events.length > 0) mocks.host!.record(events)
      },
    )
    refreshVisible = vi.fn<(events: VocabEvent[]) => void>()
    retryLevel = vi.fn<(lang: string) => void>()
    noteVersions = vi.fn<(versions: Array<{ lang: string; v: number }>) => void>()
    noteLevel = vi.fn<(lang: string, v: number) => void>()
    noteNotLearning = vi.fn<(lang: string) => void>()
    resetAccount = vi.fn<() => void>()
    markAt = vi.fn<() => unknown>(() => mocks.markAt)
    currentMark = vi.fn<(mark: DifficultWordMark) => DifficultWordMark | null>((mark) => mark)
    paragraphOf = vi.fn<() => string>(() => "The ubiquitous cat.")
    languageAt = vi.fn<(node: Node) => VocabLang | null>(() => null)
    noteSeen = vi.fn<(mark: DifficultWordMark) => void>()
    markForSelection = vi.fn<(range: Range, word: string) => DifficultWordMark | null>(() => null)
    asks = vi.fn<() => DifficultWordAsk[]>(() => mocks.asks)

    constructor(host: DifficultWordsScannerHost, options?: DifficultWordsScannerOptions) {
      mocks.host = host
      mocks.scanner = this
      mocks.scannerOptions = options ?? null
    }
  },
}))

const RECT = { left: 10, right: 60, top: 10, bottom: 30, width: 50, height: 20 } as DOMRect

function markIn(block: Element): DifficultWordMark {
  return {
    tone: "light",
    range: { getClientRects: () => [RECT], getBoundingClientRect: () => RECT } as unknown as Range,
    word: "ubiquitous",
    lemma: "ubiquitous",
    lang: "en",
    v: 1,
    block,
  }
}

/** The reader selected `text` of `element`'s text from `start`, and looked it up. */
function selectionOf(element: Element, start: number, text: string): SelectionSession {
  const node = element.firstChild!
  return {
    id: 1,
    createdAt: Date.now(),
    selectionSnapshot: {
      text,
      ranges: [
        {
          startContainer: node,
          startOffset: start,
          endContainer: node,
          endOffset: start + text.length,
        },
      ],
    },
    contextSnapshot: { text: element.textContent ?? "", paragraphs: [] },
    noteOrigin: null,
  }
}

/** The target language in the settings, as `getConfig` reads it. */
let targetCode: LanguageTag = "zh-Hans"

/** What the session sent to the frames marking their own words, and to which. */
let frameCommands: Array<{
  target: { frameId: number; instance: string } | null
  command: DifficultWordsFrameCommand
}> = []
const onCountChange = vi.fn<(count: number) => void>()

function createSession(
  setRequest = vi.fn<(request: unknown) => void>(),
  annotateInMode: (() => boolean) | null = null,
) {
  const session = new DifficultWordsSession({
    getConfig: () => ({ language: { targetCode } }) as Config,
    frames: { send: (target, command) => frameCommands.push({ target, command }) },
    setRequest,
    isAnnotationMode: () => annotateInMode !== null,
    annotate: annotateInMode ?? (() => false),
    onRestricted: vi.fn<() => void>(),
    onCountChange,
  })
  session.start()
  return session
}

/** The records sent on their own, flattened. */
function recorded(): VocabEvent[] {
  return mocks.sendMessage.mock.calls
    .filter(([type]) => type === "recordDifficultWordEvents")
    .flatMap(([, data]) => (data as { events: VocabEvent[] }).events)
}

/** The level picker's usage events, in order. */
function levelEvents() {
  return mocks.sendMessage.mock.calls
    .filter(([type]) => type === "trackDifficultWordsLevelEvent")
    .map(([, data]) => data)
}

/** Clicks the marked word under the pointer: its card opens once it is clear it was one click. */
async function openCard(mark: DifficultWordMark) {
  mocks.markAt = mark
  window.dispatchEvent(new MouseEvent("pointerdown", { button: 0, clientX: 20, clientY: 20 }))
  window.dispatchEvent(new MouseEvent("click", { button: 0, detail: 1, clientX: 20, clientY: 20 }))
  await vi.advanceTimersByTimeAsync(300)
}

/** Rests the pointer on the marked word until its ✓ shows. */
async function hover(mark: DifficultWordMark | null) {
  mocks.markAt = mark
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: 20, clientY: 20 }))
  await vi.advanceTimersByTimeAsync(16)
}

/** Presses Undo on the last notice. */
function undoLast() {
  const toast = mocks.toastAdd.mock.calls.at(-1)![0]
  toast.actionProps!.onClick()
}

/** A word the server picked to ask about, its own lemma. */
function askOf(word: string, p = 0.25): DifficultWordAsk {
  return { lang: "en", word, lemma: word, p, before: "A ", after: " thing." }
}

/** The server picked `words` to ask about, as an answer just said. */
function pick(...words: string[]) {
  mocks.asks = words.map((word) => askOf(word))
  mocks.host!.onAsks()
}

/** The reader answers the word that is up, having read it: not the instant it came. */
async function reply(known: boolean) {
  await vi.advanceTimersByTimeAsync(500)
  session!.answerSpotCheck(known)
}

/** Whether each request sent since the last look asked the server to pick words. */
function asked(): boolean[] {
  const calls = mocks.sendMessage.mock.calls.filter(([type]) => type === "judgeDifficultWords")
  mocks.sendMessage.mockClear()
  return calls.map(([, data]) => (data as { ask: boolean }).ask)
}

/** Shows the page or hides it, as switching tabs does. */
function setVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state)
  document.dispatchEvent(new Event("visibilitychange"))
}

let session: DifficultWordsSession | null = null
let page = 0

beforeEach(() => {
  targetCode = "zh-Hans"
  // A page of its own for each test: a page's spot-check is over for good.
  page += 1
  history.replaceState(null, "", `/page-${page}`)
  vi.useFakeTimers()
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16),
  )
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => clearTimeout(handle))
  document.body.innerHTML = "<p id='a'>The ubiquitous cat.</p>"
})

afterEach(() => {
  session?.dispose()
  session = null
  frameCommands = []
  mocks.markAt = null
  mocks.asks = []
  mocks.isAnnotated = false
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.replaceChildren()
  // jsdom has no Navigation API: only a test that gives the page one has it.
  Reflect.deleteProperty(window, "navigation")
})

describe("DifficultWordsSession", () => {
  // The tap itself brings out the annotation's ×.
  it.each([
    ["Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0", 1],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0", 2],
  ])(
    "annotates a marked word clicked twice in annotation mode in %s: %i×",
    async (agent, times) => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent)
      const annotate = vi.fn<() => boolean>(() => (mocks.isAnnotated = true))
      session = createSession(undefined, annotate)
      const mark = markIn(document.querySelector("#a")!)

      await openCard(mark)
      await openCard(mark)
      expect(annotate).toHaveBeenCalledTimes(times)
      expect(recorded().map(({ kind }) => kind)).toEqual(
        Array.from({ length: times }, () => "open"),
      )
    },
  )

  it("asks each language's level in turn, and judges again what was judged before one was saved", async () => {
    session = createSession()
    const host = mocks.host!

    host.onNeedsLevel(["fr", "de"], performance.now())
    host.onNeedsLevel(["es"], performance.now())
    expect(session.getView().levelLang).toBe("fr")

    session.dismissLevel()
    expect(session.getView().levelLang).toBe("de")
    const sentBefore = performance.now()
    await vi.advanceTimersByTimeAsync(10)
    await session.pickLevel("B1")
    expect(mocks.setLevel).toHaveBeenCalledWith({ lang: "de", level: "B1" })
    expect(mocks.scanner!.retryLevel).toHaveBeenCalledWith("de")
    // Every tab judges the language again, this one included, through the background.
    expect(mocks.sendMessage).toHaveBeenCalledWith("broadcastDifficultWordsLevel", {
      lang: "de",
      v: 7,
    })
    expect(session.getView().levelLang).toBe("es")

    // A request out while the level was saved: its paragraphs go again, nothing is asked.
    host.onNeedsLevel(["de", "fr"], sentBefore)
    expect(mocks.scanner!.retryLevel).toHaveBeenCalledTimes(2)
    expect(session.getView().levelLang).toBe("es")

    session.dismissLevel()
    expect(session.getView().levelLang).toBeNull()
  })

  it("records a save only once it is made, for the word it was made for", () => {
    session = createSession()
    const mark = markIn(document.querySelector("#a")!)

    session.onCardSave(mark, "dialog_opened")
    session.onCardSave(mark, "failed")
    expect(recorded()).toEqual([])

    session.onCardSave(mark, "saved")
    expect(recorded()).toEqual([
      expect.objectContaining({
        kind: "save",
        lang: "en",
        word: "ubiquitous",
        lemma: "ubiquitous",
        hl: 1,
      }),
    ])
  })

  it("records the card's I know it alone, and its undo, marking the word again where it was", async () => {
    session = createSession()
    const mark = markIn(document.querySelector("#a")!)
    await openCard(mark)
    expect(session.getView().card?.mark).toBe(mark)
    expect(mocks.scanner!.noteSeen).toHaveBeenCalledWith(mark)

    session.markCardKnown()
    const [known] = recorded()
    expect(known).toMatchObject({ kind: "known", word: "ubiquitous", lemma: "ubiquitous", hl: 1 })
    undoLast()

    const undo = expect.objectContaining({ kind: "undo", lang: "en", target: known!.id })
    // The scanner sends it with the paragraphs whose answers came since, if any.
    expect(mocks.scanner!.showLemma).toHaveBeenCalledWith("en", "ubiquitous", [undo])
    expect(recorded()).toEqual([known, undo])
    expect(mocks.scanner!.refreshVisible).not.toHaveBeenCalled()
  })

  it("reads the card's word aloud in the language it was marked in, with its paragraph around it", async () => {
    const setRequest = vi.fn<(request: unknown) => void>()
    session = createSession(setRequest)

    await openCard(markIn(document.querySelector("#a")!))

    expect(setRequest.mock.lastCall?.[0]).toMatchObject({
      readAloud: {
        text: "ubiquitous",
        origin: { language: "en", paragraph: "The ubiquitous cat." },
      },
    })
  })

  it("gives a card in a new session a read-aloud key of its own, so no earlier pick applies to it", async () => {
    const setRequest = vi.fn<(request: unknown) => void>()
    session = createSession(setRequest)
    await openCard(markIn(document.querySelector("#a")!))
    // Marking switched off and on again.
    session.dispose()
    session = createSession(setRequest)
    await openCard(markIn(document.querySelector("#a")!))

    // A closed card's request is null.
    const [first, second] = setRequest.mock.calls.flatMap(([request]) =>
      request ? [(request as { readAloud: { key: string } }).readAloud.key] : [],
    )
    expect(second).toBeDefined()
    expect(second).not.toBe(first)
  })

  it("records a card closed without I know it as opened, judging nothing again", async () => {
    session = createSession()
    const mark = markIn(document.querySelector("#a")!)
    await openCard(mark)

    session.closeCard()

    expect(session.getView().card).toBeNull()
    expect(recorded()).toEqual([
      expect.objectContaining({ kind: "open", word: "ubiquitous", lemma: "ubiquitous", hl: 1 }),
    ])
    expect(mocks.scanner!.refreshVisible).not.toHaveBeenCalled()
  })

  it("hands the scanner a threshold changed by a request, a level or the account", () => {
    session = createSession()
    const scanner = mocks.scanner!

    session.applyThresholdChange({ kind: "versions", versions: [{ lang: "en", v: 3 }] })
    expect(scanner.noteVersions).toHaveBeenCalledWith([{ lang: "en", v: 3 }])
    session.applyThresholdChange({ kind: "level", lang: "fr", v: 2 })
    expect(scanner.noteLevel).toHaveBeenCalledWith("fr", 2)
    session.applyThresholdChange({ kind: "account" })
    expect(scanner.resetAccount).toHaveBeenCalledTimes(1)
  })

  it("takes a level picked in another tab as given here: what waited for it is judged, and it is not asked", async () => {
    session = createSession()
    const host = mocks.host!
    const scanner = mocks.scanner!
    host.onNeedsLevel(["de", "fr", "es"], performance.now())
    expect(session.getView().levelLang).toBe("de")
    const sentBefore = performance.now()
    await vi.advanceTimersByTimeAsync(10)

    // The language asked now: the picker moves on.
    session.applyThresholdChange({ kind: "level", lang: "de", v: 4 })
    expect(scanner.retryLevel).toHaveBeenCalledWith("de")
    expect(scanner.noteLevel).toHaveBeenCalledWith("de", 4)
    expect(session.getView().levelLang).toBe("fr")

    // A language waiting its turn: it is not asked later.
    session.applyThresholdChange({ kind: "level", lang: "es", v: 2 })
    expect(scanner.retryLevel).toHaveBeenCalledWith("es")
    session.dismissLevel()
    expect(session.getView().levelLang).toBeNull()

    // A request out before the level came: its paragraphs go again, nothing is asked.
    host.onNeedsLevel(["de"], sentBefore)
    expect(scanner.retryLevel).toHaveBeenCalledTimes(3)
    expect(session.getView().levelLang).toBeNull()
    expect(mocks.setLevel).not.toHaveBeenCalled()
  })

  describe("a language the reader is not learning", () => {
    /** What a press on the notice's Undo started has settled. */
    const settle = () => vi.advanceTimersByTimeAsync(0)
    const notices = () => mocks.toastAdd.mock.calls.map(([toast]) => toast.title)
    const SAVED = "difficultWords.level.notLearningSaved"

    it("is saved, told to the other tabs, and left for the next language to ask about", async () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["es", "de"], performance.now())
      const sentBefore = performance.now()
      await vi.advanceTimersByTimeAsync(10)

      await session.pickNotLearning()
      expect(mocks.setSkipped.mock.calls).toEqual([[{ lang: "es", skipped: true }]])
      expect(mocks.sendMessage).toHaveBeenCalledWith("broadcastDifficultWordsNotLearning", {
        lang: "es",
        skipped: true,
      })
      expect(mocks.scanner!.noteNotLearning).toHaveBeenCalledWith("es")
      expect(session.getView().levelLang).toBe("de")
      expect(notices()).toEqual([SAVED])

      // A request out while it was saved asks nothing.
      mocks.host!.onNeedsLevel(["es"], sentBefore)
      session.dismissLevel()
      expect(session.getView().levelLang).toBeNull()

      // One sent since found it learned again, on another device.
      await vi.advanceTimersByTimeAsync(10)
      mocks.host!.onNeedsLevel(["es"], performance.now())
      expect(session.getView().levelLang).toBe("es")
    })

    it.each([
      ["offline", new Error("offline"), "difficultWords.level.notSaved"],
      ["on a server without it", new ORPCError("NOT_FOUND"), "difficultWords.level.notSaved"],
      ["signed out", new ORPCError("UNAUTHORIZED"), "difficultWords.signInRequired"],
    ])("is still asked about when it can't be saved: %s", async (_, error, notice) => {
      session = createSession()
      mocks.host!.onNeedsLevel(["es"], performance.now())
      mocks.setSkipped.mockRejectedValueOnce(error)

      await expect(session.pickNotLearning()).rejects.toBe(error)
      expect(session.getView().levelLang).toBe("es")
      expect(notices()).toEqual([notice])
      expect(mocks.scanner!.noteNotLearning).not.toHaveBeenCalled()
      expect(mocks.sendMessage).not.toHaveBeenCalledWith(
        "broadcastDifficultWordsNotLearning",
        expect.anything(),
      )
    })

    // The other tabs are told; this one is not, and its cards show the levels
    // too (the vocab.profile function of a layout).
    it("has this page's cards read the levels again once it is saved, and once it is taken back", async () => {
      const load = vi.fn<() => Promise<string>>(async () => "levels")
      const read = () =>
        layoutQueries.client.query({ ...vocabProfilesQuery("reader"), queryFn: load })
      session = createSession()
      mocks.host!.onNeedsLevel(["es"], performance.now())
      await read()

      mocks.setSkipped.mockRejectedValueOnce(new Error("offline"))
      await expect(session.pickNotLearning()).rejects.toThrow("offline")
      await read()
      expect(load).toHaveBeenCalledTimes(1)

      await session.pickNotLearning()
      await read()
      expect(load).toHaveBeenCalledTimes(2)

      undoLast()
      await settle()
      await read()
      expect(load).toHaveBeenCalledTimes(3)
    })

    it("can be taken back only once it is saved, and is then asked about first again", async () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["es", "de"], performance.now())
      let saved = () => {}
      mocks.setSkipped.mockReturnValueOnce(
        new Promise((resolve) => {
          saved = () => resolve({ skipped: ["es"] })
        }),
      )
      const saving = session.pickNotLearning()
      await settle()
      expect(notices()).toEqual([])
      saved()
      await saving
      expect(session.getView().levelLang).toBe("de")

      undoLast()
      undoLast()
      await settle()
      expect(mocks.setSkipped.mock.calls.slice(1)).toEqual([[{ lang: "es", skipped: false }]])
      expect(mocks.sendMessage).toHaveBeenCalledWith("broadcastDifficultWordsNotLearning", {
        lang: "es",
        skipped: false,
      })
      expect(mocks.scanner!.retryLevel).toHaveBeenCalledWith("es")
      expect(session.getView().levelLang).toBe("es")
      session.dismissLevel()
      expect(session.getView().levelLang).toBe("de")
    })

    it("stays so, with Undo offered again, when taking it back can't be saved", async () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["es"], performance.now())
      await session.pickNotLearning()

      mocks.setSkipped.mockRejectedValueOnce(new Error("offline"))
      undoLast()
      await settle()
      expect(notices()).toEqual([SAVED, "difficultWords.level.notSaved", SAVED])
      expect(session.getView().levelLang).toBeNull()
      expect(mocks.scanner!.retryLevel).not.toHaveBeenCalled()

      undoLast()
      await settle()
      expect(session.getView().levelLang).toBe("es")
    })

    it("asks nothing on Undo when a level was given in the settings meanwhile", async () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["es"], performance.now())
      await session.pickNotLearning()
      session.applyThresholdChange({ kind: "level", lang: "es", v: 3 })

      undoLast()
      await settle()
      expect(session.getView().levelLang).toBeNull()
    })

    it("is taken back for the session marking the page now, when marking was off and on since", async () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["es"], performance.now())
      await session.pickNotLearning()
      session.dispose()
      session = createSession()

      undoLast()
      await settle()
      expect(mocks.scanner!.retryLevel).toHaveBeenCalledWith("es")
      expect(session.getView().levelLang).toBeNull()
    })

    it("ends the question of the session marking the page now, when marking was off and on during the save", async () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["es"], performance.now())
      let saved = () => {}
      mocks.setSkipped.mockReturnValueOnce(
        new Promise((resolve) => {
          saved = () => resolve({ skipped: ["es"] })
        }),
      )
      const saving = session.pickNotLearning()
      session.dispose()
      session = createSession()
      mocks.host!.onNeedsLevel(["es"], performance.now())
      expect(session.getView().levelLang).toBe("es")

      saved()
      await saving
      expect(session.getView().levelLang).toBeNull()
      expect(mocks.scanner!.noteNotLearning).toHaveBeenCalledWith("es")
    })

    it("follows what is said in another tab or the settings", () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["es", "de"], performance.now())

      session.applyThresholdChange({ kind: "notLearning", lang: "es", skipped: true })
      expect(mocks.scanner!.noteNotLearning).toHaveBeenCalledWith("es")
      expect(session.getView().levelLang).toBe("de")
      expect(mocks.toastAdd).not.toHaveBeenCalled()

      // The server says then whether it needs a level.
      session.applyThresholdChange({ kind: "notLearning", lang: "es", skipped: false })
      expect(mocks.scanner!.retryLevel).toHaveBeenCalledWith("es")
      expect(session.getView().levelLang).toBe("de")
    })

    it("has no word asked about any more", () => {
      session = createSession()
      mocks.asks = [askOf("lucid"), { ...askOf("sobremesa"), lang: "es" }]
      mocks.host!.onAsks()
      session.startSpotCheck()
      expect(session.getView().spotCheck?.word.word).toBe("lucid")

      session.applyThresholdChange({ kind: "notLearning", lang: "en", skipped: true })
      expect(session.getView().spotCheck?.word.word).toBe("sobremesa")
      session.applyThresholdChange({ kind: "notLearning", lang: "es", skipped: true })
      expect(session.getView().spotCheck).toBeNull()
    })
  })

  describe("the level picker's usage events", () => {
    const shown = (lang: VocabLang) => ({
      event: "difficult_words_level_shown",
      properties: { lang },
    })
    const picked = (lang: VocabLang) => ({
      event: "difficult_words_level_picked",
      properties: { lang },
    })
    const dismissed = (lang: VocabLang, method: string) => ({
      event: "difficult_words_level_dismissed",
      properties: { lang, method },
    })

    it("tells a language shown once, when its turn comes, and closed by its ×", () => {
      session = createSession()
      const host = mocks.host!

      host.onNeedsLevel(["fr", "de"], performance.now())
      host.onNeedsLevel(["fr", "de"], performance.now())
      expect(levelEvents()).toEqual([shown("fr")])

      session.dismissLevel()
      expect(levelEvents()).toEqual([shown("fr"), dismissed("fr", "close"), shown("de")])

      // Closed, a language is not asked again.
      host.onNeedsLevel(["fr"], performance.now())
      expect(levelEvents()).toHaveLength(3)
    })

    it("tells a level picked once it is saved, not when the save failed", async () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["fr"], performance.now())

      mocks.setLevel.mockRejectedValueOnce(new Error("offline"))
      await expect(session.pickLevel("B1")).rejects.toThrow("offline")
      expect(levelEvents()).toEqual([shown("fr")])

      await session.pickLevel("B1")
      expect(levelEvents()).toEqual([shown("fr"), picked("fr")])
    })

    it("tells a language the reader is not learning once that is saved, and shown again on Undo", async () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["es"], performance.now())

      mocks.setSkipped.mockRejectedValueOnce(new Error("offline"))
      await expect(session.pickNotLearning()).rejects.toThrow("offline")
      expect(levelEvents()).toEqual([shown("es")])

      await session.pickNotLearning()
      undoLast()
      await vi.advanceTimersByTimeAsync(0)
      expect(levelEvents()).toEqual([shown("es"), dismissed("es", "not_learning"), shown("es")])
    })

    it("tells a level saved after marking stopped", async () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["fr"], performance.now())

      const saving = session.pickLevel("B1")
      session.dispose()
      await saving

      expect(levelEvents()).toEqual([shown("fr"), picked("fr")])
    })

    it("tells marking switched off only while the picker is up", () => {
      session = createSession()
      session.noteLevelDismissed("scan_off")
      expect(levelEvents()).toEqual([])

      mocks.host!.onNeedsLevel(["fr", "de"], performance.now())
      session.noteLevelDismissed("scan_off")
      session.dispose()
      // The language still waiting was never asked.
      expect(levelEvents()).toEqual([shown("fr"), dismissed("fr", "scan_off")])
    })

    it("tells nothing when the picker goes for another tab's level, or with the page", () => {
      session = createSession()
      mocks.host!.onNeedsLevel(["fr"], performance.now())
      session.applyThresholdChange({ kind: "level", lang: "fr", v: 4 })
      expect(session.getView().levelLang).toBeNull()

      mocks.host!.onNeedsLevel(["de"], performance.now())
      session.dispose()
      expect(levelEvents()).toEqual([shown("fr"), shown("de")])
    })
  })

  it("leaves a click on a word in a control to the control, whether native or by its role", async () => {
    document.body.innerHTML = `
      <p id="a">The ubiquitous cat.</p>
      <a href="#" id="link">The ubiquitous cat.</a>
      <div role="tab"><span id="tab">The ubiquitous cat.</span></div>
      <ul role="listbox"><li role="option" id="option">The ubiquitous cat.</li></ul>
      <div contenteditable="false"><p id="readOnly">The ubiquitous cat.</p></div>`
    session = createSession()

    const results: Record<string, { prevented: boolean; opened: boolean }> = {}
    for (const id of ["link", "tab", "option", "a", "readOnly"]) {
      const target = document.querySelector(`#${id}`)!
      mocks.markAt = markIn(target)
      window.dispatchEvent(new MouseEvent("pointerdown", { button: 0, clientX: 20, clientY: 20 }))
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        detail: 1,
        clientX: 20,
        clientY: 20,
      })
      target.dispatchEvent(click)
      await vi.advanceTimersByTimeAsync(300)

      results[id] = {
        prevented: click.defaultPrevented,
        opened: (session.getView().card?.mark as DifficultWordMark | undefined)?.block === target,
      }
    }

    expect(results).toEqual({
      link: { prevented: false, opened: false },
      tab: { prevented: false, opened: false },
      option: { prevented: false, opened: false },
      a: { prevented: true, opened: true },
      // A read-only view of an editor is prose: its words open.
      readOnly: { prevented: true, opened: true },
    })
  })

  it("opens the word as painted when the click's wait ends, and none once it is unmarked", async () => {
    session = createSession()
    const clicked = markIn(document.querySelector("#a")!)
    const repainted = markIn(document.querySelector("#a")!)
    mocks.scanner!.currentMark.mockReturnValueOnce(repainted)
    await openCard(clicked)
    expect(mocks.scanner!.currentMark).toHaveBeenCalledWith(clicked)
    expect(session.getView().card?.mark).toBe(repainted)

    session.closeCard()
    mocks.scanner!.currentMark.mockReturnValueOnce(null)
    await openCard(clicked)
    expect(session.getView().card).toBeNull()
  })

  it("shows the ✓ on the word as painted when the pointer's wait ends", async () => {
    session = createSession()
    const hovered = markIn(document.querySelector("#a")!)
    const repainted = markIn(document.querySelector("#a")!)
    mocks.scanner!.currentMark.mockReturnValueOnce(repainted)
    await hover(hovered)
    await vi.advanceTimersByTimeAsync(300)

    expect(session.getView().check?.mark).toBe(repainted)
  })

  it("undoes the ✓ by recording the undo alone", async () => {
    session = createSession()
    const mark = markIn(document.querySelector("#a")!)
    await hover(mark)
    await vi.advanceTimersByTimeAsync(300)
    expect(session.getView().check?.mark).toBe(mark)

    expect(mocks.scanner!.noteSeen).not.toHaveBeenCalled()
    session.markCheckKnown()
    expect(mocks.scanner!.noteSeen).toHaveBeenCalledWith(mark)
    const [known] = recorded()
    undoLast()

    const undo = expect.objectContaining({ kind: "undo", lang: "en", target: known!.id })
    expect(mocks.scanner!.showLemma).toHaveBeenCalledWith("en", "ubiquitous", [undo])
    expect(recorded()).toEqual([known, undo])
    expect(mocks.scanner!.refreshVisible).not.toHaveBeenCalled()
  })

  it("closes a card left open, pinned, once its word is said known elsewhere, with no record of it", async () => {
    document.body.innerHTML = "<p id='a'>The ubiquitous cat.</p><p id='b'>So ubiquitous.</p>"
    session = createSession()
    await openCard(markIn(document.querySelector("#a")!))
    // The ✓ on the same word in another paragraph.
    await hover(markIn(document.querySelector("#b")!))
    await vi.advanceTimersByTimeAsync(300)
    session.markCheckKnown()

    expect(session.getView().card).toBeNull()
    expect(recorded().map((event) => event.kind)).toEqual(["known"])

    // Or in another tab.
    await openCard(markIn(document.querySelector("#a")!))
    session.applyLemmaChange({ lang: "en", lemma: "ubiquitous", known: true })
    expect(session.getView().card).toBeNull()
    expect(recorded().map((event) => event.kind)).toEqual(["known"])
  })

  it("hands an Undo to the session marking the page now, which judges the screen again with it", async () => {
    const first = createSession()
    const mark = markIn(document.querySelector("#a")!)
    await hover(mark)
    await vi.advanceTimersByTimeAsync(300)
    first.markCheckKnown()
    const [known] = recorded()

    // Switched off and on again within the Undo's time.
    first.dispose()
    session = createSession()
    undoLast()

    expect(mocks.scanner!.refreshVisible).toHaveBeenCalledWith([
      expect.objectContaining({ kind: "undo", lang: "en", target: known!.id }),
    ])
    expect(recorded()).toEqual([known])
  })

  it("still hides the next word's ✓ when the pointer leaves it, after a ✓ was pressed", async () => {
    session = createSession()
    const block = document.querySelector("#a")!
    await hover(markIn(block))
    await vi.advanceTimersByTimeAsync(300)
    // Pressed: the ✓ goes away under the pointer, which never leaves it.
    session.checkPointerEnter()
    session.markCheckKnown()

    const next = markIn(block)
    await hover(next)
    await vi.advanceTimersByTimeAsync(300)
    expect(session.getView().check?.mark).toBe(next)
    await hover(null)
    await vi.advanceTimersByTimeAsync(300)
    expect(session.getView().check).toBeNull()
  })

  it("records a marked word looked up under its lemma, and counts it seen; another word by its paragraph's language", () => {
    session = createSession()
    const block = document.querySelector("#a")!
    const mark = markIn(block)
    mocks.scanner!.markForSelection.mockImplementation((_range, word) =>
      word === mark.word ? mark : null,
    )
    mocks.scanner!.languageAt.mockReturnValue("en")

    session.onSelectionLookup(selectionOf(block, 4, "ubiquitous"))
    session.onSelectionLookup(selectionOf(block, 15, "cat"))
    // More than one word.
    session.onSelectionLookup(selectionOf(block, 4, "ubiquitous cat"))

    expect(mocks.scanner!.noteSeen).toHaveBeenCalledTimes(1)
    expect(mocks.scanner!.noteSeen).toHaveBeenCalledWith(mark)
    const [marked, other] = recorded()
    expect(recorded()).toHaveLength(2)
    expect(marked).toMatchObject({
      kind: "lookup",
      lang: "en",
      word: "ubiquitous",
      lemma: "ubiquitous",
      hl: 1,
    })
    expect(other).toMatchObject({ kind: "lookup", lang: "en", word: "cat" })
    expect(other).not.toHaveProperty("lemma")
    expect(other).not.toHaveProperty("hl")
  })

  describe("the spot-check", () => {
    const BLOCKS = [{ id: "b1", text: "The ubiquitous cat." }]

    it("waits for the reader to settle, then asks the words picked one at a time, three at most", async () => {
      session = createSession()
      expect(session.getView()).toMatchObject({ spotCheck: null, spotCheckWaiting: false })

      pick("tentative", "dwindle", "ledger", "almanac")
      expect(session.getView()).toMatchObject({ spotCheck: null, spotCheckWaiting: true })

      session.startSpotCheck()
      expect(session.getView()).toMatchObject({
        spotCheck: { word: askOf("tentative"), number: 1, total: 3 },
        spotCheckWaiting: false,
      })

      await reply(false)
      expect(session.getView().spotCheck).toEqual({ word: askOf("dwindle"), number: 2, total: 3 })
      await reply(true)
      expect(session.getView().spotCheck).toEqual({ word: askOf("ledger"), number: 3, total: 3 })
      await reply(false)
      expect(session.getView()).toMatchObject({ spotCheck: null, spotCheckWaiting: false })
    })

    it("takes a press right after a word came up as the second of a double-click, not an answer", async () => {
      session = createSession()
      pick("tentative", "dwindle")
      session.startSpotCheck()
      await vi.advanceTimersByTimeAsync(2_000)

      session.answerSpotCheck(true)
      await vi.advanceTimersByTimeAsync(499)
      session.answerSpotCheck(true)

      expect(recorded()).toEqual([expect.objectContaining({ kind: "answer", lemma: "tentative" })])
      expect(session.getView().spotCheck).toMatchObject({ word: askOf("dwindle"), number: 2 })

      await vi.advanceTimersByTimeAsync(1)
      session.answerSpotCheck(false)

      expect(recorded()).toEqual([
        expect.objectContaining({ lemma: "tentative", known: true }),
        expect.objectContaining({ lemma: "dwindle", known: false }),
      ])
      expect(session.getView().spotCheck).toBeNull()
    })

    it("asks as many as were picked when they are fewer than three", () => {
      session = createSession()
      pick("tentative")

      session.startSpotCheck()

      expect(session.getView().spotCheck).toMatchObject({ number: 1, total: 1 })
    })

    it("records an answer with the chance the word was picked, and only that for one not known", async () => {
      session = createSession()
      pick("tentative")
      session.startSpotCheck()

      await reply(false)

      expect(recorded()).toEqual([
        {
          id: expect.any(String),
          lang: "en",
          kind: "answer",
          word: "tentative",
          lemma: "tentative",
          known: false,
          p: 0.25,
          at: expect.any(String),
        },
      ])
      expect(mocks.scanner!.hideLemma).not.toHaveBeenCalled()
      expect(mocks.toastAdd).not.toHaveBeenCalled()
      expect(mocks.sendMessage).not.toHaveBeenCalledWith(
        "broadcastDifficultWordLemma",
        expect.anything(),
      )
    })

    it("unmarks a word answered known in every tab, and takes the answer back with its Undo", async () => {
      session = createSession()
      pick("tentative", "dwindle")
      session.startSpotCheck()

      await reply(true)

      const [answer] = recorded()
      expect(answer).toMatchObject({ kind: "answer", lemma: "tentative", known: true, p: 0.25 })
      expect(mocks.scanner!.hideLemma).toHaveBeenCalledWith("en", "tentative")
      expect(mocks.sendMessage).toHaveBeenCalledWith("broadcastDifficultWordLemma", {
        lang: "en",
        lemma: "tentative",
        known: true,
      })

      undoLast()

      const undo = expect.objectContaining({ kind: "undo", lang: "en", target: answer!.id })
      expect(mocks.scanner!.showLemma).toHaveBeenCalledWith("en", "tentative", [undo])
      expect(recorded()).toEqual([answer, undo])
      expect(mocks.sendMessage).toHaveBeenCalledWith("broadcastDifficultWordLemma", {
        lang: "en",
        lemma: "tentative",
        known: false,
      })
      // The next question stays up: only the answer was taken back.
      expect(session.getView().spotCheck).toMatchObject({ word: askOf("dwindle"), number: 2 })
    })

    it("is over once closed: the page asks no more, even with marking switched off and on", async () => {
      session = createSession()
      await mocks.host!.judge(BLOCKS)
      expect(asked()).toEqual([true])
      pick("tentative", "dwindle")
      session.startSpotCheck()
      // Enough words to ask about: no more are picked.
      await mocks.host!.judge(BLOCKS)
      expect(asked()).toEqual([false])

      session.dismissSpotCheck()

      expect(session.getView()).toMatchObject({ spotCheck: null, spotCheckWaiting: false })
      expect(recorded()).toEqual([])
      await mocks.host!.judge(BLOCKS)
      pick("ledger")
      session.startSpotCheck()
      expect(session.getView()).toMatchObject({ spotCheck: null, spotCheckWaiting: false })

      session.dispose()
      session = createSession()
      await mocks.host!.judge(BLOCKS)
      pick("ledger")
      expect(asked()).toEqual([false, false])
      expect(session.getView().spotCheckWaiting).toBe(false)

      // Another page, as a single-page app moves to: it has a spot-check of its own.
      history.pushState(null, "", `/page-${page}/next`)
      await mocks.host!.judge(BLOCKS)
      pick("ledger")
      expect(asked()).toEqual([true])
      expect(session.getView().spotCheckWaiting).toBe(true)
    })

    it("asks a page once, wherever on it the reader is and however often they come back to it", () => {
      session = createSession()
      pick("tentative")
      session.startSpotCheck()
      session.dismissSpotCheck()

      // Further down the same page.
      history.pushState(null, "", `/page-${page}#further-down`)
      pick("ledger")
      expect(session.getView().spotCheckWaiting).toBe(false)

      // Another page of a single-page app, then back to the first.
      history.pushState(null, "", `/page-${page}/other`)
      pick("ledger")
      expect(session.getView().spotCheckWaiting).toBe(true)
      session.startSpotCheck()
      session.dismissSpotCheck()
      history.pushState(null, "", `/page-${page}`)
      pick("almanac")
      expect(session.getView().spotCheckWaiting).toBe(false)
    })

    it("knows a page that rewrites its address as the reader scrolls by its entry in the tab's history", async () => {
      // The Navigation API as the browser keeps it: rewriting the address in place keeps the
      // entry, and moving to a fragment or to another page makes a new one.
      const navigation = { currentEntry: { key: `first-${page}` } }
      Object.defineProperty(window, "navigation", { configurable: true, value: navigation })
      session = createSession()
      pick("tentative")
      session.startSpotCheck()
      session.dismissSpotCheck()

      // A forum putting the post the reader is at in its address, an endless list its page.
      history.replaceState(null, "", `/page-${page}/7`)
      await mocks.host!.judge(BLOCKS)
      pick("tentative", "ledger")
      history.replaceState(null, "", `/page-${page}/7?page=2`)
      await mocks.host!.judge(BLOCKS)
      pick("tentative", "ledger")
      expect(asked()).toEqual([false, false])
      expect(session.getView().spotCheckWaiting).toBe(false)

      // Then down to a fragment of it, by a link: a new entry, at an address the page had.
      navigation.currentEntry = { key: `second-${page}` }
      history.pushState(null, "", `/page-${page}/7?page=2#reply`)
      pick("ledger")
      expect(session.getView().spotCheckWaiting).toBe(false)

      // Another page of a single-page app has a spot-check of its own.
      navigation.currentEntry = { key: `third-${page}` }
      history.pushState(null, "", `/page-${page}/other`)
      pick("ledger")
      expect(session.getView().spotCheckWaiting).toBe(true)
    })

    it("stops waiting when the reader settles on a page already asked, and waits afresh on the next page with words", () => {
      session = createSession()
      pick("tentative")
      session.startSpotCheck()
      session.dismissSpotCheck()

      // Words picked on another page of a single-page app wait for the reader to settle,
      // who goes back to the first page before then and settles there.
      history.pushState(null, "", `/page-${page}/other`)
      pick("ledger")
      expect(session.getView().spotCheckWaiting).toBe(true)
      history.pushState(null, "", `/page-${page}`)
      session.startSpotCheck()
      expect(session.getView()).toMatchObject({ spotCheck: null, spotCheckWaiting: false })

      // The wait starts again, so the next page's words are asked once the reader settles there.
      history.pushState(null, "", `/page-${page}/third`)
      pick("almanac")
      expect(session.getView().spotCheckWaiting).toBe(true)
      session.startSpotCheck()
      expect(session.getView().spotCheck).toMatchObject({ word: askOf("almanac"), number: 1 })
    })

    it("is over for the page when marking is switched off under a question", () => {
      session = createSession()
      pick("tentative")
      session.startSpotCheck()

      session.dispose()
      session = createSession()
      pick("tentative")

      expect(session.getView().spotCheckWaiting).toBe(false)
    })

    it("lets a question go after 30 seconds left alone, counted afresh for each one and only while the page shows", async () => {
      session = createSession()
      pick("tentative", "dwindle")
      session.startSpotCheck()

      await vi.advanceTimersByTimeAsync(29_000)
      session.answerSpotCheck(false)
      await vi.advanceTimersByTimeAsync(29_000)
      expect(session.getView().spotCheck).toMatchObject({ number: 2 })

      setVisibility("hidden")
      await vi.advanceTimersByTimeAsync(120_000)
      expect(session.getView().spotCheck).toMatchObject({ number: 2 })

      setVisibility("visible")
      await vi.advanceTimersByTimeAsync(29_999)
      expect(session.getView().spotCheck).toMatchObject({ number: 2 })
      await vi.advanceTimersByTimeAsync(1)
      expect(session.getView().spotCheck).toBeNull()

      // Left alone, the page asks no more.
      pick("ledger")
      expect(session.getView().spotCheckWaiting).toBe(false)
    })

    it("does not ask about a word the reader looked up, opened or said known here", async () => {
      session = createSession()
      const block = document.querySelector("#a")!
      mocks.scanner!.languageAt.mockReturnValue("en")
      // Looked up as "Tentative", not marked; "ubiquitous" opened; "dwindle" said known in another tab.
      session.onSelectionLookup(selectionOf(block, 4, "Tentative"))
      await openCard(markIn(block))
      session.applyLemmaChange({ lang: "en", lemma: "dwindle", known: true })

      pick("tentative", "ubiquitous", "dwindle", "ledger")
      session.startSpotCheck()

      expect(session.getView().spotCheck).toMatchObject({
        word: askOf("ledger"),
        number: 1,
        total: 1,
      })
    })

    it("starts none when every word picked is one the reader did something with", async () => {
      session = createSession()
      pick("ubiquitous")
      expect(session.getView().spotCheckWaiting).toBe(true)
      await openCard(markIn(document.querySelector("#a")!))

      session.startSpotCheck()

      expect(session.getView()).toMatchObject({ spotCheck: null, spotCheckWaiting: false })
      // The page may still ask, of words picked later.
      await mocks.host!.judge(BLOCKS)
      expect(asked()).toEqual([true])
      pick("ledger")
      expect(session.getView().spotCheckWaiting).toBe(true)
    })

    it("moves on from a question about a word the reader says they know by its ✓ instead", async () => {
      session = createSession()
      const mark = markIn(document.querySelector("#a")!)
      pick("ubiquitous", "ledger", "dwindle")
      session.startSpotCheck()
      expect(session.getView().spotCheck).toMatchObject({ word: askOf("ubiquitous") })

      await hover(mark)
      await vi.advanceTimersByTimeAsync(300)
      session.markCheckKnown()

      expect(session.getView().spotCheck).toMatchObject({ word: askOf("ledger"), number: 2 })
      expect(recorded()).toEqual([expect.objectContaining({ kind: "known", lemma: "ubiquitous" })])

      // One still to come is passed over, and with none left the spot-check is over.
      session.applyLemmaChange({ lang: "en", lemma: "dwindle", known: true })
      await reply(false)
      expect(session.getView().spotCheck).toBeNull()
    })

    it("shares its corner with the level picker: neither shows while the other is up", () => {
      session = createSession()
      const host = mocks.host!

      // The picker first: words wait until it is closed.
      host.onNeedsLevel(["fr"], performance.now())
      pick("tentative", "dwindle")
      expect(session.getView()).toMatchObject({ levelLang: "fr", spotCheckWaiting: false })
      session.startSpotCheck()
      expect(session.getView().spotCheck).toBeNull()
      session.dismissLevel()
      expect(session.getView()).toMatchObject({ levelLang: null, spotCheckWaiting: true })

      // A question first: the picker waits until the spot-check is over.
      session.startSpotCheck()
      host.onNeedsLevel(["de"], performance.now())
      expect(session.getView()).toMatchObject({ levelLang: null, spotCheck: { number: 1 } })
      session.dismissSpotCheck()
      expect(session.getView()).toMatchObject({ levelLang: "de", spotCheck: null })
    })
  })

  it("sends the reader's own language with each request, and the words seen to the background", async () => {
    session = createSession()
    const host = mocks.host!
    const seen: DifficultWordSeen[] = [
      { lang: "en", v: 2, word: "Ubiquitous", lemma: "ubiquitous" },
    ]

    await host.judge([{ id: "b1", text: "The ubiquitous cat." }])
    host.seen(seen)

    expect(mocks.sendMessage).toHaveBeenCalledWith("judgeDifficultWords", {
      own: "zh-Hans",
      blocks: [{ id: "b1", text: "The ubiquitous cat." }],
      events: undefined,
      ask: true,
    })
    expect(mocks.sendMessage).toHaveBeenCalledWith("recordDifficultWordsSeen", { seen })
  })

  it("sends the target language the settings have now, not the one marking was started with", async () => {
    session = createSession()
    const host = mocks.host!

    await host.judge([{ id: "b1", text: "The ubiquitous cat." }])
    targetCode = "es"
    await host.judge([{ id: "b2", text: "The ubiquitous dog." }])

    const owns = mocks.sendMessage.mock.calls
      .filter(([type]) => type === "judgeDifficultWords")
      .map(([, data]) => (data as { own: string }).own)
    expect(owns).toEqual(["zh-Hans", "es"])
  })

  it("gives the pointer cursor to the hovered word's paragraph, not the page", async () => {
    session = createSession()
    const block = document.querySelector("#a")!

    await hover(markIn(block))
    expect(block.hasAttribute(DIFFICULT_WORD_HOVER_ATTRIBUTE)).toBe(true)
    expect(document.documentElement.hasAttribute(DIFFICULT_WORD_HOVER_ATTRIBUTE)).toBe(false)

    await hover(null)
    expect(block.hasAttribute(DIFFICULT_WORD_HOVER_ATTRIBUTE)).toBe(false)
  })
})

describe("the book sections of the ebook reader, frames marking their own words", () => {
  afterEach(() => {
    mocks.readerBookId = null
  })

  it("leaves the reader's own page alone, the words to mark being the book's", () => {
    session = createSession()
    const skipDocument = mocks.scannerOptions?.skipDocument
    expect(skipDocument?.()).toBe(false)
    // Asked each time: the site's app can move into the reader and out of it.
    mocks.readerBookId = "33333333-3333-4333-8333-333333333333"
    expect(skipDocument?.()).toBe(true)
  })

  it("passes on the reader reading in a section it started, for the spot-check", () => {
    session = createSession()
    const heard: FrameActivity[] = []
    const unsubscribe = session.subscribeFrameActivity((activity) => heard.push(activity))

    session.receiveFrameEvent(7, "a", {
      kind: "active",
      pointer: { x: 1, y: 2 },
      selecting: false,
      interacted: true,
    })
    expect(heard).toEqual([])

    session.receiveFrameEvent(7, "a", { kind: "hello" })
    session.receiveFrameEvent(7, "a", {
      kind: "active",
      pointer: { x: 1, y: 2 },
      selecting: true,
      interacted: false,
    })
    expect(heard).toEqual([{ pointer: { x: 1, y: 2 }, selecting: true, interacted: false }])

    unsubscribe()
    session.receiveFrameEvent(7, "a", {
      kind: "active",
      pointer: null,
      selecting: false,
      interacted: true,
    })
    expect(heard).toHaveLength(1)
  })

  /** A word marked in a section, as the frame names it. */
  function frameMark(id: number, word = "ubiquitous"): FrameMark {
    return { id, lang: "en", word, lemma: word, v: 1 }
  }

  /** What the session sent to one frame, with no pings among it. */
  function sentTo(frameId: number) {
    return frameCommands
      .filter(({ target, command }) => target?.frameId === frameId && command.kind !== "ping")
      .map(({ command }) => command)
  }

  function pingsTo(frameId: number) {
    return frameCommands.filter(
      ({ target, command }) => target?.frameId === frameId && command.kind === "ping",
    ).length
  }

  it("calls on the sections already there, and starts each that says hello with the words said known so far", () => {
    session = createSession()
    expect(frameCommands).toEqual([{ target: null, command: { kind: "announce" } }])
    session.applyLemmaChange({ lang: "en", lemma: "ubiquitous", known: true })

    session.receiveFrameEvent(7, "a", { kind: "hello" })
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    expect(sentTo(7)).toEqual([
      { kind: "start", asking: true, hidden: [["en", "ubiquitous"]], signedOut: false },
    ])

    // The frame shows another section now: a new one starts, the last one is gone.
    session.receiveFrameEvent(7, "b", { kind: "hello" })
    expect(frameCommands.at(-1)).toEqual({
      target: { frameId: 7, instance: "b" },
      command: { kind: "start", asking: true, hidden: [["en", "ubiquitous"]], signedOut: false },
    })
    // Another frame saying hello: the ones before are looked for, as the reader
    // turning to the next chapter takes the last one away without a word.
    session.receiveFrameEvent(9, "c", { kind: "hello" })
    expect(pingsTo(7)).toBe(1)
    // Anything from a section not started is from before.
    session.receiveFrameEvent(7, "a", { kind: "recovered" })
  })

  it("looks for its sections only while the page shows, and at once when it shows again", async () => {
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(pingsTo(7)).toBe(1)

    // Hidden, the reader leaves no book: no ping to keep the background awake.
    setVisibility("hidden")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(pingsTo(7)).toBe(1)

    setVisibility("visible")
    expect(pingsTo(7)).toBe(2)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(pingsTo(7)).toBe(3)
  })

  it("asks the sections which word was looked up when the ebook reader relays it, and records the one they name", () => {
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    /** A selection the ebook reader relayed from a book section, as text alone. */
    const relayed = (text: string): SelectionSession => ({
      id: 1,
      createdAt: Date.now(),
      selectionSnapshot: { text, ranges: [], fromOtherFrame: true },
      contextSnapshot: { text, paragraphs: [] },
      noteOrigin: null,
    })

    session.onSelectionLookup(relayed(" ubiquitous "))
    // More than one word.
    session.onSelectionLookup(relayed("ubiquitous cat"))
    expect(sentTo(7).filter(({ kind }) => kind === "lookup")).toEqual([
      { kind: "lookup", word: "ubiquitous" },
    ])
    expect(recorded()).toEqual([])

    session.receiveFrameEvent(7, "a", {
      kind: "lookedUp",
      word: { lang: "en", word: "ubiquitous", lemma: "ubiquitous", v: 1 },
    })
    // From a section not started: from before.
    session.receiveFrameEvent(9, "z", { kind: "lookedUp", word: { lang: "en", word: "cat" } })

    expect(recorded()).toHaveLength(1)
    expect(recorded()[0]).toMatchObject({
      kind: "lookup",
      lang: "en",
      word: "ubiquitous",
      lemma: "ubiquitous",
      hl: 1,
    })
  })

  it("starts a section opened after a refusal as signed out asking nothing, until the reader is signed in again", async () => {
    let signedIn = false
    mocks.sendMessage.mockImplementation((type: string) =>
      Promise.resolve(type === "getDifficultWordsSignedIn" ? signedIn : undefined),
    )
    onTestFinished(() => {
      mocks.sendMessage.mockImplementation(() => Promise.resolve())
    })
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    session.receiveFrameEvent(7, "a", { kind: "failure", failure: { kind: "signedOut" } })

    // The next chapter, while the page is signed out.
    session.receiveFrameEvent(8, "b", { kind: "hello" })
    expect(sentTo(8)).toEqual([{ kind: "start", asking: true, hidden: [], signedOut: true }])

    // Back still signed out: nothing asks again.
    setVisibility("visible")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentTo(8).at(-1)).toMatchObject({ kind: "start" })

    // Back signed in: every section asks again, the one started meanwhile too.
    signedIn = true
    setVisibility("visible")
    await vi.waitFor(() => {
      expect(sentTo(8).at(-1)).toEqual({ kind: "resume" })
      expect(sentTo(7).at(-1)).toEqual({ kind: "resume" })
    })
  })

  it("starts sections as usual once another account signed in, its own answers saying the rest", () => {
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    session.receiveFrameEvent(7, "a", { kind: "failure", failure: { kind: "signedOut" } })

    session.applyThresholdChange({ kind: "account" })
    session.receiveFrameEvent(8, "b", { kind: "hello" })

    expect(sentTo(8)).toEqual([{ kind: "start", asking: true, hidden: [], signedOut: false }])
  })

  it("shows a section's ✓ and card where it says, and records what the reader does with its words", async () => {
    const setRequest = vi.fn<(request: unknown) => void>()
    session = createSession(setRequest)
    session.receiveFrameEvent(7, "a", { kind: "hello" })

    session.receiveFrameEvent(7, "a", {
      kind: "check",
      check: { mark: frameMark(1), rect: { right: 300, top: 120 } },
    })
    expect(session.getView().check).toEqual({
      mark: frameMark(1),
      rect: { right: 300, top: 120 },
    })
    session.checkPointerEnter()
    expect(sentTo(7).at(-1)).toEqual({ kind: "checkPointer", over: true })

    session.markCheckKnown()
    expect(session.getView().check).toBeNull()
    expect(sentTo(7).slice(-3)).toEqual([
      { kind: "dropCheck" },
      { kind: "noteSeen", mark: { lang: "en", word: "ubiquitous", lemma: "ubiquitous", v: 1 } },
      { kind: "hideLemma", lang: "en", lemma: "ubiquitous" },
    ])
    // The page's own words lose it too.
    expect(mocks.scanner!.hideLemma).toHaveBeenCalledWith("en", "ubiquitous")
    expect(recorded()).toEqual([
      expect.objectContaining({ kind: "known", word: "ubiquitous", hl: 1 }),
    ])

    session.receiveFrameEvent(7, "a", {
      kind: "open",
      opened: {
        mark: frameMark(2, "ephemeral"),
        anchor: { x: 40, y: 200 },
        paragraph: "An ephemeral cat.",
      },
    })
    expect(session.getView().card).toMatchObject({
      mark: frameMark(2, "ephemeral"),
      anchor: { x: 40, y: 200 },
    })
    expect(setRequest.mock.lastCall?.[0]).toMatchObject({
      selectionText: "ephemeral",
      contextText: "An ephemeral cat.",
    })
    expect(sentTo(7).at(-1)).toEqual({
      kind: "noteSeen",
      mark: { lang: "en", word: "ephemeral", lemma: "ephemeral", v: 1 },
    })

    // The same word named again is the same mark: no "open" for the card it replaces.
    session.receiveFrameEvent(7, "a", {
      kind: "open",
      opened: { mark: frameMark(2, "ephemeral"), anchor: { x: 40, y: 200 }, paragraph: "" },
    })
    expect(recorded().filter((event) => event.kind === "open")).toEqual([])
  })

  it("shows one ✓ at a time: a section's takes the place of the page's, and goes when the section takes it away", async () => {
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    const mark = markIn(document.querySelector("#a")!)
    await hover(mark)
    await vi.advanceTimersByTimeAsync(300)
    expect(session.getView().check?.mark).toBe(mark)

    session.receiveFrameEvent(7, "a", {
      kind: "check",
      check: { mark: frameMark(1), rect: { right: 300, top: 120 } },
    })
    expect(session.getView().check?.mark).toEqual(frameMark(1))
    // The page's own ✓ was taken away without a word back.
    await hover(null)
    await vi.advanceTimersByTimeAsync(300)
    expect(session.getView().check?.mark).toEqual(frameMark(1))

    session.receiveFrameEvent(7, "a", { kind: "check", check: null })
    expect(session.getView().check).toBeNull()
  })

  it("counts each word once, in the page and its sections, and forgets a section that went", () => {
    session = createSession()
    mocks.scanner!.markedLemmas.mockReturnValue(["en\u0000ubiquitous"])
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    session.receiveFrameEvent(7, "a", {
      kind: "marks",
      lemmas: ["en\u0000ubiquitous", "en\u0000ephemeral"],
      asks: [],
    })
    expect(onCountChange).toHaveBeenLastCalledWith(2)
    session.receiveFrameEvent(7, "a", {
      kind: "check",
      check: { mark: frameMark(1), rect: { right: 300, top: 120 } },
    })

    session.receiveFrameEvent(7, "a", { kind: "gone" })
    expect(onCountChange).toHaveBeenLastCalledWith(1)
    expect(session.getView().check).toBeNull()
    // Gone, it hears nothing more.
    session.applyLemmaChange({ lang: "en", lemma: "lucid", known: true })
    expect(sentTo(7).at(-1)).toEqual({ kind: "start", asking: true, hidden: [], signedOut: false })
  })

  it("asks about the words a section picked, and tells the sections when not to pick any", async () => {
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    session.receiveFrameEvent(7, "a", { kind: "marks", lemmas: [], asks: [askOf("lucid")] })
    expect(session.getView().spotCheckWaiting).toBe(true)

    session.startSpotCheck()
    expect(session.getView().spotCheck?.word.word).toBe("lucid")
    expect(sentTo(7).at(-1)).toEqual({ kind: "asking", asking: false })
    await reply(false)
    // Over: the page asks no more, and the sections pick none.
    expect(session.getView().spotCheck).toBeNull()
    expect(sentTo(7).filter((command) => command.kind === "asking")).toEqual([
      { kind: "asking", asking: false },
    ])
  })

  it("takes back an Undo in the section the word was said known in, with what it judged since", () => {
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    session.receiveFrameEvent(7, "a", {
      kind: "check",
      check: { mark: frameMark(1), rect: { right: 300, top: 120 } },
    })
    session.markCheckKnown()
    const [known] = recorded()

    undoLast()

    const undo = expect.objectContaining({ kind: "undo", target: known!.id })
    expect(sentTo(7).at(-1)).toEqual({
      kind: "showLemma",
      lang: "en",
      lemma: "ubiquitous",
      events: [undo],
    })
    // The page's own words only mark it again.
    expect(mocks.scanner!.showLemma).toHaveBeenLastCalledWith("en", "ubiquitous", undefined)
    expect(mocks.scanner!.refreshVisible).not.toHaveBeenCalled()
  })

  it("takes back an Undo with the screen of the section shown last, once the one it came from is gone", () => {
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    session.receiveFrameEvent(7, "a", {
      kind: "check",
      check: { mark: frameMark(1), rect: { right: 300, top: 120 } },
    })
    session.markCheckKnown()
    const [known] = recorded()
    session.receiveFrameEvent(7, "a", { kind: "gone" })
    session.receiveFrameEvent(8, "b", { kind: "hello" })

    undoLast()

    expect(sentTo(8).slice(-2)).toEqual([
      { kind: "showLemma", lang: "en", lemma: "ubiquitous" },
      {
        kind: "refreshVisible",
        events: [expect.objectContaining({ kind: "undo", target: known!.id })],
      },
    ])
  })

  it("passes on to the sections the thresholds, the words from other tabs and the end of marking", () => {
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })

    session.applyThresholdChange({ kind: "versions", versions: [{ lang: "en", v: 3 }] })
    session.applyThresholdChange({ kind: "level", lang: "en", v: 4 })
    session.applyThresholdChange({ kind: "notLearning", lang: "es", skipped: true })
    session.applyLemmaChange({ lang: "en", lemma: "lucid", known: false })
    session.applyThresholdChange({ kind: "account" })
    session.dispose()
    session = null

    expect(sentTo(7).slice(1)).toEqual([
      { kind: "noteVersions", versions: [{ lang: "en", v: 3 }] },
      { kind: "retryLevel", lang: "en" },
      { kind: "noteLevel", lang: "en", v: 4 },
      { kind: "noteNotLearning", lang: "es" },
      { kind: "showLemma", lang: "en", lemma: "lucid" },
      { kind: "resetAccount" },
      { kind: "stop" },
    ])
  })

  it("asks a section's level and needs it from a request sent before the level was saved, on the wall clock", async () => {
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    const sentBefore = performance.timeOrigin + performance.now()
    session.receiveFrameEvent(7, "a", { kind: "needsLevel", langs: ["de"], sentAt: sentBefore })
    expect(session.getView().levelLang).toBe("de")
    await vi.advanceTimersByTimeAsync(10)
    await session.pickLevel("B1")
    expect(sentTo(7).at(-1)).toEqual({ kind: "retryLevel", lang: "de" })

    // Found by a request sent before the level was saved: judged again, not asked.
    session.receiveFrameEvent(7, "a", { kind: "needsLevel", langs: ["de"], sentAt: sentBefore })
    expect(session.getView().levelLang).toBeNull()
    expect(sentTo(7).filter((command) => command.kind === "retryLevel")).toHaveLength(2)
  })

  it("looks for its sections every few seconds while there are any", async () => {
    session = createSession()
    session.receiveFrameEvent(7, "a", { kind: "hello" })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(pingsTo(7)).toBe(1)

    session.receiveFrameEvent(7, "a", { kind: "gone" })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(pingsTo(7)).toBe(1)
  })
})
