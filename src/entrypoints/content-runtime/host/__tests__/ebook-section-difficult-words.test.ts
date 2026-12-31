// @vitest-environment jsdom
import type { VocabEvent } from "@read-frog/api-contract"
import type { DifficultWordsFrameCommand } from "@/utils/difficult-words/frames"
import type { DocumentLayerHost } from "@/utils/difficult-words/layer"
import type {
  DifficultWordMark,
  DifficultWordsScannerOptions,
} from "@/utils/difficult-words/scanner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
  handlers: new Map<string, (message: { data: any }) => unknown>(),
  layers: [] as Array<{
    host: DocumentLayerHost
    options?: DifficultWordsScannerOptions
    start: ReturnType<typeof vi.fn>
    dispose: ReturnType<typeof vi.fn>
    halt: ReturnType<typeof vi.fn>
    lookup: ReturnType<typeof vi.fn>
    hideLemma: ReturnType<typeof vi.fn>
    showLemma: ReturnType<typeof vi.fn>
    noteNotLearning: ReturnType<typeof vi.fn>
    noteSeen: ReturnType<typeof vi.fn>
    checkPointerEnter: ReturnType<typeof vi.fn>
    dropCheck: ReturnType<typeof vi.fn>
    markedLemmas: ReturnType<typeof vi.fn>
    asks: ReturnType<typeof vi.fn>
  }>,
  keys: new Map<string, () => void>(),
  /** How far this window's viewport is from the top window's: a page turned moves it. */
  offset: { x: 0, y: 0 },
}))

vi.mock("@/utils/message", () => ({
  sendMessage: mocks.sendMessage,
  onMessage: (type: string, handler: (message: { data: any }) => unknown) => {
    mocks.handlers.set(type, handler)
    return () => mocks.handlers.delete(type)
  },
}))
vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: async () => ({
    language: { targetCode: "zh-Hans" },
    difficultWords: { enabled: true, shortcut: "Alt+Shift+V" },
  }),
}))
vi.mock("@tanstack/hotkeys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/hotkeys")>()),
  HotkeyManager: {
    getInstance: () => ({
      register: (chord: string, callback: () => void) => {
        mocks.keys.set(chord, callback)
        return { unregister: () => mocks.keys.delete(chord) }
      },
    }),
  },
}))
vi.mock("@/utils/difficult-words/viewport", () => ({
  toTopViewport: ({ x, y }: { x: number; y: number }) => ({
    x: x + mocks.offset.x,
    y: y + mocks.offset.y,
  }),
}))
vi.mock("@/utils/difficult-words/layer", () => ({
  DocumentLayer: class {
    start = vi.fn<() => void>()
    dispose = vi.fn<() => void>()
    halt = vi.fn<() => void>()
    lookup = vi.fn<(range: Range, word: string) => unknown>(() => null)
    hideLemma = vi.fn<() => void>()
    showLemma = vi.fn<() => void>()
    noteNotLearning = vi.fn<() => void>()
    noteSeen = vi.fn<() => void>()
    checkPointerEnter = vi.fn<() => void>()
    dropCheck = vi.fn<() => void>()
    markedLemmas = vi.fn<() => string[]>(() => ["en\u0000ubiquitous"])
    asks = vi.fn<() => unknown[]>(() => [])

    constructor(
      readonly host: DocumentLayerHost,
      readonly options?: DifficultWordsScannerOptions,
    ) {
      mocks.layers.push(this)
    }
  },
}))

const { markEbookSection } = await import("../ebook-section-difficult-words")

/** What the frame told the page through the background, but its hellos. */
function told(kind?: string) {
  return mocks.sendMessage.mock.calls
    .filter(([type]) => type === "sendDifficultWordsFrameEvent")
    .map(([, data]) => (data as { event: { kind: string } }).event)
    .filter((event) => (kind ? event.kind === kind : event.kind !== "hello"))
}

function command(sent: DifficultWordsFrameCommand, instance?: string) {
  return mocks.handlers.get("difficultWordsFrameCommand")!({
    data: { instance, command: sent },
  })
}

const START: DifficultWordsFrameCommand = {
  kind: "start",
  asking: true,
  hidden: [["en", "lucid"]],
  signedOut: false,
}

let stop: (() => void) | null = null

beforeEach(() => {
  mocks.sendMessage.mockImplementation(async (type) =>
    type === "getDifficultWordsSignedIn" ? true : undefined,
  )
})

afterEach(() => {
  stop?.()
  stop = null
  mocks.layers.length = 0
  mocks.handlers.clear()
  mocks.keys.clear()
  mocks.offset = { x: 0, y: 0 }
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.useRealTimers()
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

describe("a book section's marking", () => {
  it("says hello once loaded and when the page calls, and marks its words once started", async () => {
    stop = await markEbookSection()
    expect(told("hello")).toHaveLength(1)
    command({ kind: "announce" })
    expect(told("hello")).toHaveLength(2)
    expect(mocks.layers).toHaveLength(0)

    command(START)
    command(START)
    expect(mocks.layers).toHaveLength(1)
    const [layer] = mocks.layers
    expect(layer!.start).toHaveBeenCalledTimes(1)
    // The pages beside the one shown are judged ahead, as a web page's next screen is.
    expect(layer!.options).toEqual({ scrollMargin: "100%" })
    // The words said known in the page so far stay unmarked here too.
    expect(layer!.hideLemma).toHaveBeenCalledWith("en", "lucid")
  })

  it("asks nothing once started after the page was refused as signed out, until resumed", async () => {
    stop = await markEbookSection()

    command({ ...START, signedOut: true })

    const layer = mocks.layers[0]!
    expect(layer.halt).toHaveBeenCalledWith({ kind: "signedOut" })
    expect(layer.halt.mock.invocationCallOrder[0]).toBeLessThan(
      layer.start.mock.invocationCallOrder[0]!,
    )
  })

  it("judges with the page's choice of asking, and the reader's own language", async () => {
    stop = await markEbookSection()
    command(START)
    const host = mocks.layers[0]!.host
    await host.judge([{ id: "b1", text: "A lucid cat." }])
    command({ kind: "asking", asking: false })
    await host.judge([{ id: "b2", text: "A cat." }])

    const judged = mocks.sendMessage.mock.calls.filter(([type]) => type === "judgeDifficultWords")
    expect(judged.map(([, data]) => data)).toEqual([
      {
        own: "zh-Hans",
        blocks: [{ id: "b1", text: "A lucid cat." }],
        events: undefined,
        ask: true,
      },
      { own: "zh-Hans", blocks: [{ id: "b2", text: "A cat." }], events: undefined, ask: false },
    ])
  })

  it("tells the page its ✓, a word opened, its marks once an answer is painted, and when a level is needed", async () => {
    vi.useFakeTimers()
    stop = await markEbookSection()
    command(START)
    const host = mocks.layers[0]!.host
    const mark = { lang: "en", word: "lucid", lemma: "lucid", v: 2 } as DifficultWordMark

    host.onCheck({ mark, rect: { right: 300, top: 120 } })
    host.onOpen({ mark, anchor: { x: 40, y: 200 }, paragraph: "A lucid cat.", range: new Range() })
    host.onMarksChange()
    host.onAsks()
    await vi.advanceTimersByTimeAsync(0)
    host.onNeedsLevel(["de"], 1_000)
    host.onEmpty()

    const frameMark = { id: 1, lang: "en", word: "lucid", lemma: "lucid", v: 2 }
    expect(told()).toEqual([
      { kind: "check", check: { mark: frameMark, rect: { right: 300, top: 120 } } },
      // The range stays in the frame.
      {
        kind: "open",
        opened: { mark: frameMark, anchor: { x: 40, y: 200 }, paragraph: "A lucid cat." },
      },
      { kind: "marks", lemmas: ["en\u0000ubiquitous"], asks: [] },
      { kind: "needsLevel", langs: ["de"], sentAt: performance.timeOrigin + 1_000 },
    ])
  })

  it("does what the page says, for its own instance only, and stops", async () => {
    stop = await markEbookSection()
    const [, hello] = mocks.sendMessage.mock.calls.find(
      ([type]) => type === "sendDifficultWordsFrameEvent",
    )!
    const { instance } = hello as { instance: string }
    command(START, instance)
    const layer = mocks.layers[0]!

    command(
      { kind: "noteSeen", mark: { lang: "en", word: "lucid", lemma: "lucid", v: 1 } },
      instance,
    )
    command({ kind: "checkPointer", over: true }, instance)
    command({ kind: "noteNotLearning", lang: "es" }, instance)
    command({ kind: "dropCheck" }, "another frame's")
    command({ kind: "ping" }, instance)
    expect(layer.noteSeen).toHaveBeenCalledWith({ lang: "en", word: "lucid", lemma: "lucid", v: 1 })
    expect(layer.checkPointerEnter).toHaveBeenCalledTimes(1)
    expect(layer.noteNotLearning).toHaveBeenCalledWith("es")
    expect(layer.dropCheck).not.toHaveBeenCalled()

    command({ kind: "stop" }, instance)
    expect(layer.dispose).toHaveBeenCalledTimes(1)
  })

  it("tells the page of the reader reading in the book, and where the pointer rests, while the page may ask about words", async () => {
    vi.useFakeTimers()
    vi.spyOn(performance, "now").mockImplementation(() => Date.now())
    stop = await markEbookSection()
    // Not marking: nothing to tell.
    window.dispatchEvent(new MouseEvent("pointerdown", { clientX: 5, clientY: 5 }))
    expect(told("active")).toEqual([])

    command(START)
    window.dispatchEvent(new MouseEvent("pointerdown", { clientX: 30, clientY: 40 }))
    // The frame at the top window's corner: the pointer's place is the same in both.
    expect(told("active")).toEqual([
      { kind: "active", pointer: { x: 30, y: 40 }, selecting: false, interacted: true },
    ])

    // At most once a second: what came meanwhile goes once the second is up,
    // a key pressed counted and the pointer where it rests.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }))
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 900, clientY: 60 }))
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 950, clientY: 70 }))
    await vi.advanceTimersByTimeAsync(999)
    expect(told("active")).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(told("active")[1]).toEqual({
      kind: "active",
      pointer: { x: 950, y: 70 },
      selecting: false,
      interacted: true,
    })

    // The pointer moved, and nothing more: where it rests, but no reading.
    await vi.advanceTimersByTimeAsync(5_000)
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 980, clientY: 30 }))
    expect(told("active")[2]).toEqual({
      kind: "active",
      pointer: { x: 980, y: 30 },
      selecting: false,
      interacted: false,
    })

    // Text selected, or let go, is told at once: the selection toolbar is up for it.
    const paragraph = document.createElement("p")
    paragraph.textContent = "A lucid cat."
    document.body.append(paragraph)
    window.getSelection()!.selectAllChildren(paragraph)
    document.dispatchEvent(new Event("selectionchange"))
    expect(told("active")).toHaveLength(4)
    expect(told("active")[3]).toMatchObject({ selecting: true, interacted: true })

    // The page asked about its words: it needs to hear no more, what waited included.
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 1, clientY: 1 }))
    command({ kind: "asking", asking: false })
    await vi.advanceTimersByTimeAsync(2_000)
    window.dispatchEvent(new MouseEvent("pointerdown", { clientX: 1, clientY: 1 }))
    expect(told("active")).toHaveLength(4)
  })

  it("tells where the pointer rests as the reader turns pages under it", async () => {
    vi.useFakeTimers()
    vi.spyOn(performance, "now").mockImplementation(() => Date.now())
    stop = await markEbookSection()
    command(START)
    mocks.offset = { x: 100, y: 48 }
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 1000, clientY: 60 }))

    for (const turn of [1, 2, 3]) {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }))
      // The reader turns the page once the key is heard here: the frame moves a
      // page to the left under the pointer, which hears nothing of it.
      mocks.offset = { x: 100 - 800 * turn, y: 48 }
      await vi.advanceTimersByTimeAsync(1_000)
    }
    const resting = { kind: "active", pointer: { x: 1100, y: 108 }, selecting: false }
    expect(told("active")).toEqual([
      { ...resting, interacted: false },
      { ...resting, interacted: true },
      { ...resting, interacted: true },
      { ...resting, interacted: true },
    ])
  })

  it("sends what waits as the pointer leaves the book, and no place for it after", async () => {
    vi.useFakeTimers()
    vi.spyOn(performance, "now").mockImplementation(() => Date.now())
    stop = await markEbookSection()
    command(START)
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 600, clientY: 300 }))
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 700, clientY: 60 }))
    expect(told("active")).toHaveLength(1)

    // From one part of the book to another: it waits.
    const paragraph = document.createElement("p")
    document.body.append(paragraph)
    paragraph.dispatchEvent(
      new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
    )
    expect(told("active")).toHaveLength(1)

    paragraph.dispatchEvent(new MouseEvent("pointerout", { bubbles: true }))
    expect(told("active")[1]).toEqual({
      kind: "active",
      pointer: { x: 700, y: 60 },
      selecting: false,
      interacted: false,
    })
    await vi.advanceTimersByTimeAsync(2_000)
    expect(told("active")).toHaveLength(2)

    // A key pressed in the book, which keeps the focus: the pointer is elsewhere.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }))
    expect(told("active")[2]).toEqual({
      kind: "active",
      pointer: null,
      selecting: false,
      interacted: true,
    })
  })

  it("says which word was looked up when it has it selected, its layer counting a marked one seen", async () => {
    stop = await markEbookSection()
    command(START)
    const layer = mocks.layers[0]!
    const paragraph = document.createElement("p")
    paragraph.textContent = "A lucid cat."
    document.body.append(paragraph)
    const range = document.createRange()
    range.setStart(paragraph.firstChild!, 2)
    range.setEnd(paragraph.firstChild!, 7)
    window.getSelection()!.addRange(range)
    // The mark, with its place in this document.
    layer.lookup.mockReturnValue({ lang: "en", word: "lucid", lemma: "lucid", v: 2, range })

    command({ kind: "lookup", word: "lucid" })
    // Not the word selected here.
    command({ kind: "lookup", word: "cat" })

    expect(layer.lookup).toHaveBeenCalledTimes(1)
    expect(layer.lookup.mock.calls[0]![1]).toBe("lucid")
    expect((layer.lookup.mock.calls[0]![0] as Range).toString()).toBe("lucid")
    expect(told("lookedUp")).toEqual([
      { kind: "lookedUp", word: { lang: "en", word: "lucid", lemma: "lucid", v: 2 } },
    ])
  })

  it("says goodbye when the reader leaves the section", async () => {
    stop = await markEbookSection()
    command(START)

    window.dispatchEvent(new Event("pagehide"))

    expect(told("gone")).toHaveLength(1)
    expect(mocks.layers[0]!.dispose).toHaveBeenCalledTimes(1)
  })

  it("keeps marking when the page is only kept for going back to", async () => {
    stop = await markEbookSection()
    command(START)

    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))

    expect(told("gone")).toEqual([])
    expect(mocks.layers[0]!.dispose).not.toHaveBeenCalled()
  })

  it("records an undo sent once it no longer marks, as just after the reader left it", async () => {
    const undo = (id: string): VocabEvent => ({
      id,
      lang: "en",
      kind: "undo",
      target: `${id}-record`,
      at: "2026-12-09T00:00:00.000Z",
    })
    const recorded = () =>
      mocks.sendMessage.mock.calls
        .filter(([type]) => type === "recordDifficultWordEvents")
        .map(([, data]) => data)
    stop = await markEbookSection()
    command(START)
    // While it marks, the layer sends it with the paragraphs it judges again.
    command({ kind: "showLemma", lang: "en", lemma: "lucid", events: [undo("a")] })
    expect(mocks.layers[0]!.showLemma).toHaveBeenCalledWith("en", "lucid", [undo("a")])
    command({ kind: "stop" })

    command({ kind: "showLemma", lang: "en", lemma: "lucid", events: [undo("b")] })
    command({ kind: "refreshVisible", events: [undo("c")] })
    command({ kind: "showLemma", lang: "en", lemma: "cat" })

    expect(recorded()).toEqual([{ events: [undo("b")] }, { events: [undo("c")] }])
  })

  it("passes the difficult-words key on to the page, for a signed-in reader", async () => {
    stop = await markEbookSection()
    await vi.waitFor(() => expect(mocks.keys.has("Alt+Shift+V")).toBe(true))
    mocks.keys.get("Alt+Shift+V")!()
    expect(told("toggle")).toHaveLength(1)

    stop?.()
    stop = null
    mocks.sendMessage.mockClear()
    mocks.sendMessage.mockImplementation(async (type) =>
      type === "getDifficultWordsSignedIn" ? false : undefined,
    )
    stop = await markEbookSection()
    await vi.waitFor(() =>
      expect(mocks.sendMessage).toHaveBeenCalledWith("getDifficultWordsSignedIn", undefined),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.keys.has("Alt+Shift+V")).toBe(false)
  })

  it("holds the key while it marks, whatever became of the account, as the page holds its own", async () => {
    const answers: Array<(signedIn: boolean) => void> = []
    mocks.sendMessage.mockImplementation((type) =>
      type === "getDifficultWordsSignedIn"
        ? new Promise((resolve) => answers.push(resolve))
        : Promise.resolve(undefined),
    )
    stop = await markEbookSection()
    await vi.waitFor(() => expect(answers).toHaveLength(1))

    // Started before the account's answer: taken at once, and kept whatever it is.
    command(START)
    expect(mocks.keys.has("Alt+Shift+V")).toBe(true)
    answers[0]!(false)
    await new Promise((resolve) => setTimeout(resolve, 0))
    mocks.keys.get("Alt+Shift+V")!()
    expect(told("toggle")).toHaveLength(1)

    // Stopped: kept only for a signed-in reader.
    command({ kind: "stop" })
    expect(answers).toHaveLength(2)
    answers[1]!(false)
    await vi.waitFor(() => expect(mocks.keys.has("Alt+Shift+V")).toBe(false))
  })

  it("looks again whether to take the key as the reader comes back to the book", async () => {
    let signedIn = false
    mocks.sendMessage.mockImplementation(async (type) =>
      type === "getDifficultWordsSignedIn" ? signedIn : undefined,
    )
    stop = await markEbookSection()
    await vi.waitFor(() =>
      expect(mocks.sendMessage).toHaveBeenCalledWith("getDifficultWordsSignedIn", undefined),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.keys.has("Alt+Shift+V")).toBe(false)

    // Signed in meanwhile, in another tab.
    signedIn = true
    window.dispatchEvent(new FocusEvent("focus"))

    await vi.waitFor(() => expect(mocks.keys.has("Alt+Shift+V")).toBe(true))
  })
})
