// @vitest-environment jsdom
import type { VocabEvent, VocabLang } from "@read-frog/api-contract"
import type { LanguageTag } from "@read-frog/definitions"
import type { Mock } from "vitest"
import type { SelectionSession } from "../../selection-toolbar/atoms"
import type { Config } from "@/types/config/config"
import type { DifficultWordMark, DifficultWordsScannerHost } from "@/utils/difficult-words/scanner"
import type { DifficultWordSeen } from "@/utils/difficult-words/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DIFFICULT_WORD_HOVER_ATTRIBUTE } from "@/utils/difficult-words/styles"
import { DifficultWordsSession } from "../session"

interface Toast {
  actionProps?: { onClick: () => void }
}

/** What the tests look at of the scanner the session made. */
interface FakeScanner {
  showLemma: Mock<(lang: string, lemma: string, events?: VocabEvent[]) => void>
  refreshVisible: Mock<(events: VocabEvent[]) => void>
  retryLevel: Mock<(lang: string) => void>
  noteVersions: Mock<(versions: Array<{ lang: string; v: number }>) => void>
  noteLevel: Mock<(lang: string, v: number) => void>
  resetAccount: Mock<() => void>
  noteSeen: Mock<(mark: DifficultWordMark) => void>
  markForSelection: Mock<(range: Range, word: string) => DifficultWordMark | null>
  languageAt: Mock<(node: Node) => VocabLang | null>
  currentMark: Mock<(mark: DifficultWordMark) => DifficultWordMark | null>
}

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(...args: any[]) => Promise<unknown>>(() => Promise.resolve()),
  setLevel: vi.fn<(input: { lang: string }) => Promise<unknown>>(async ({ lang }) => ({
    lang,
    level: "B1",
    thresholdRank: 5000,
    v: 7,
  })),
  toastAdd: vi.fn<(toast: Toast) => string>(() => "toast"),
  host: null as DifficultWordsScannerHost | null,
  scanner: null as FakeScanner | null,
  markAt: null as unknown,
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/utils/orpc/client", () => ({ orpcClient: { vocab: { setLevel: mocks.setLevel } } }))
vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: mocks.toastAdd, close: vi.fn<(id: string) => void>() },
}))
vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/error-action", () => ({ logInUrl: () => "https://example.com/log-in" }))
vi.mock("@/components/ui/selection-popover/inline-error", () => ({
  createSelectionToolbarPrecheckError: () => ({ description: "unavailable" }),
}))
vi.mock("@/utils/custom-actions", () => ({
  resolveDifficultWordLookupAction: () => ({ id: "dictionary", enabled: true }),
}))
vi.mock("@/utils/difficult-words/scanner", () => ({
  DifficultWordsScanner: class {
    count = 0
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
    resetAccount = vi.fn<() => void>()
    markAt = vi.fn<() => unknown>(() => mocks.markAt)
    currentMark = vi.fn<(mark: DifficultWordMark) => DifficultWordMark | null>((mark) => mark)
    paragraphOf = vi.fn<() => string>(() => "The ubiquitous cat.")
    languageAt = vi.fn<(node: Node) => VocabLang | null>(() => null)
    noteSeen = vi.fn<(mark: DifficultWordMark) => void>()
    markForSelection = vi.fn<(range: Range, word: string) => DifficultWordMark | null>(() => null)

    constructor(host: DifficultWordsScannerHost) {
      mocks.host = host
      mocks.scanner = this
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

function createSession() {
  const session = new DifficultWordsSession({
    getConfig: () => ({ language: { targetCode } }) as Config,
    setRequest: vi.fn<(request: unknown) => void>(),
    isAnnotationMode: () => false,
    annotate: () => false,
    onRestricted: vi.fn<() => void>(),
    onCountChange: vi.fn<(count: number) => void>(),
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

let session: DifficultWordsSession | null = null

beforeEach(() => {
  targetCode = "zh-Hans"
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
  mocks.markAt = null
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe("DifficultWordsSession", () => {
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
        opened: session.getView().card?.mark.block === target,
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
