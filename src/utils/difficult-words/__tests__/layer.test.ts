// @vitest-environment jsdom
import type { DocumentLayerHost } from "../layer"
import type { DifficultWordMark } from "../scanner"
import { PAGE_TOOLS_OWN_CLICKS_ATTRIBUTE } from "@read-frog/definitions"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { markPagePanelOpen } from "@/utils/page-panels"
import { DocumentLayer } from "../layer"

const mocks = vi.hoisted(() => ({
  markAt: null as unknown,
  /** Where the frame sits in the top window, as a key: none in the top window. */
  placement: "",
  /** How far the document's viewport is from the top window's. */
  offset: { x: 0, y: 0 },
}))

vi.mock("../scanner", () => ({
  DifficultWordsScanner: class {
    start = vi.fn<() => void>()
    dispose = vi.fn<() => void>()
    setHover = vi.fn<(mark: unknown) => void>()
    noteNotLearning = vi.fn<(lang: string) => void>()
    markAt = vi.fn<() => unknown>(() => mocks.markAt)
    currentMark = vi.fn<(current: unknown) => unknown>((current) => current)
    paragraphOf = vi.fn<() => string>(() => "The ubiquitous cat.")
  },
}))
vi.mock("../viewport", () => ({
  framePlacement: () => mocks.placement,
  toTopViewport: ({ x, y }: { x: number; y: number }) => ({
    x: x + mocks.offset.x,
    y: y + mocks.offset.y,
  }),
}))

const RECT = { left: 10, right: 60, top: 10, bottom: 30, width: 50, height: 20 } as DOMRect

function mark(): DifficultWordMark {
  return {
    tone: "light",
    range: { getClientRects: () => [RECT], getBoundingClientRect: () => RECT } as unknown as Range,
    word: "ubiquitous",
    lemma: "ubiquitous",
    lang: "en",
    v: 1,
    block: document.querySelector("#a")!,
  }
}

function createLayer() {
  const host = {
    onCheck: vi.fn<DocumentLayerHost["onCheck"]>(),
    onOpen: vi.fn<DocumentLayerHost["onOpen"]>(),
  } as unknown as DocumentLayerHost & {
    onCheck: ReturnType<typeof vi.fn>
    onOpen: ReturnType<typeof vi.fn>
  }
  const layer = new DocumentLayer(host)
  layer.start()
  return { layer, host }
}

/**
 * Moves the pointer onto `marked` (or off any mark) and lets one frame pass:
 * a ✓ shows `CHECK_DELAY_MS` (300 ms) after, so the caller waits that long.
 */
async function hover(marked: DifficultWordMark | null) {
  mocks.markAt = marked
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: 20, clientY: 20 }))
  await vi.advanceTimersByTimeAsync(16)
}

let layer: DocumentLayer | null = null

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16),
  )
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => clearTimeout(handle))
  document.body.innerHTML = "<p id='a'>The ubiquitous cat.</p>"
})

afterEach(() => {
  layer?.dispose()
  layer = null
  mocks.markAt = null
  mocks.placement = ""
  mocks.offset = { x: 0, y: 0 }
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe("DocumentLayer", () => {
  it("gives the ✓ and the card of a word in a frame at their places in the top window", async () => {
    mocks.offset = { x: 100, y: 50 }
    const created = createLayer()
    layer = created.layer
    const word = mark()

    await hover(word)
    await vi.advanceTimersByTimeAsync(300)
    expect(created.host.onCheck).toHaveBeenLastCalledWith({
      mark: word,
      rect: { right: 160, top: 60 },
    })

    window.dispatchEvent(new MouseEvent("pointerdown", { button: 0, clientX: 20, clientY: 20 }))
    window.dispatchEvent(
      new MouseEvent("click", { button: 0, detail: 1, clientX: 20, clientY: 20 }),
    )
    await vi.advanceTimersByTimeAsync(300)
    // The ✓ goes as the card comes.
    expect(created.host.onCheck).toHaveBeenLastCalledWith(null)
    expect(created.host.onOpen).toHaveBeenCalledWith({
      mark: word,
      anchor: { x: 110, y: 84 },
      paragraph: "The ubiquitous cat.",
      range: word.range,
    })
  })

  it("takes the ✓ away once the pointer leaves the document, unless it went onto the ✓", async () => {
    const created = createLayer()
    layer = created.layer
    await hover(mark())
    await vi.advanceTimersByTimeAsync(300)

    // Onto the ✓, which a frame's word has in the top window.
    document.dispatchEvent(new MouseEvent("pointerout", { relatedTarget: null }))
    await vi.advanceTimersByTimeAsync(16)
    layer.checkPointerEnter()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(created.host.onCheck).not.toHaveBeenLastCalledWith(null)

    // Off the ✓, and elsewhere.
    layer.checkPointerLeave()
    await vi.advanceTimersByTimeAsync(300)
    expect(created.host.onCheck).toHaveBeenLastCalledWith(null)
  })

  it("takes the ✓ away when its frame moves under it, as a page of a book is turned", async () => {
    mocks.placement = "0,0"
    const created = createLayer()
    layer = created.layer
    await hover(mark())
    await vi.advanceTimersByTimeAsync(300)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(created.host.onCheck).toHaveBeenCalledTimes(1)

    mocks.placement = "-600,0"
    await vi.advanceTimersByTimeAsync(250)
    expect(created.host.onCheck).toHaveBeenLastCalledWith(null)
  })

  it("shows no ✓ for a word its frame moved from under the pointer, as a page turned", async () => {
    mocks.placement = "0,0"
    const created = createLayer()
    layer = created.layer
    const word = mark()

    // The page turns before the ✓ is due, and the pointer hears nothing of it.
    await hover(word)
    mocks.placement = "-600,0"
    await vi.advanceTimersByTimeAsync(1_000)
    // Or as the pointer moves, before the word under it is looked for.
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 20, clientY: 20 }))
    mocks.placement = "0,0"
    await vi.advanceTimersByTimeAsync(1_000)
    expect(created.host.onCheck).not.toHaveBeenCalled()

    // Its next move finds the word under it again.
    await hover(word)
    await vi.advanceTimersByTimeAsync(300)
    expect(created.host.onCheck).toHaveBeenLastCalledWith({
      mark: word,
      rect: { right: 60, top: 10 },
    })
  })

  it("forgets a ✓ the session took away, without telling it back", async () => {
    const created = createLayer()
    layer = created.layer
    await hover(mark())
    await vi.advanceTimersByTimeAsync(300)

    layer.dropCheck()
    await hover(null)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(created.host.onCheck).toHaveBeenCalledTimes(1)
  })

  it("takes the ✓ away from a word in a language the reader says they are not learning", async () => {
    const created = createLayer()
    layer = created.layer
    await hover(mark())
    await vi.advanceTimersByTimeAsync(300)

    layer.noteNotLearning("es")
    expect(created.host.onCheck).not.toHaveBeenLastCalledWith(null)
    layer.noteNotLearning("en")
    expect(created.host.onCheck).toHaveBeenLastCalledWith(null)
  })

  it("opens a word's card on a click, unless the page takes the clicks there itself", async () => {
    const created = createLayer()
    layer = created.layer
    mocks.markAt = mark()
    const block = document.querySelector("#a")!
    const pageClick = vi.fn<(event: Event) => void>()
    block.addEventListener("click", pageClick)
    const click = async () => {
      const at = { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }
      block.dispatchEvent(new MouseEvent("pointerdown", at))
      block.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }))
      await vi.advanceTimersByTimeAsync(300)
    }

    await click()
    expect(created.host.onOpen).toHaveBeenCalledOnce()
    expect(pageClick).not.toHaveBeenCalled()

    // A pen in hand on readfrog.app: the click marks the word.
    document.body.setAttribute(PAGE_TOOLS_OWN_CLICKS_ATTRIBUTE, "")
    await click()
    document.body.removeAttribute(PAGE_TOOLS_OWN_CLICKS_ATTRIBUTE)
    expect(created.host.onOpen).toHaveBeenCalledOnce()
    expect(pageClick).toHaveBeenCalledOnce()
    expect(pageClick.mock.calls[0]![0].defaultPrevented).toBe(false)
  })

  it("opens a word's card for a finger with touch events alone, as in Edge after a zoom", async () => {
    const created = createLayer()
    layer = created.layer
    mocks.markAt = mark()
    const block = document.querySelector("#a")!
    const at = { clientX: 20, clientY: 20 }
    block.dispatchEvent(
      Object.assign(new Event("touchstart", { bubbles: true }), { changedTouches: [at] }),
    )
    block.dispatchEvent(new MouseEvent("click", { ...at, bubbles: true, detail: 1 }))
    await vi.advanceTimersByTimeAsync(300)
    expect(created.host.onOpen).toHaveBeenCalledOnce()
  })

  it("opens no card for a double tap whose second click the paragraph gesture took", async () => {
    const created = createLayer()
    layer = created.layer
    mocks.markAt = mark()
    const block = document.querySelector("#a")!
    const at = { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }
    const press = () =>
      block.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerType: "touch" }))

    press()
    block.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }))
    await vi.advanceTimersByTimeAsync(90)
    press()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(created.host.onOpen).not.toHaveBeenCalled()

    // A finger that scrolls on is no second tap.
    press()
    block.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }))
    await vi.advanceTimersByTimeAsync(90)
    block.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        clientX: 20,
        clientY: 60,
        pointerType: "touch",
      }),
    )
    await vi.advanceTimersByTimeAsync(1_000)
    expect(created.host.onOpen).toHaveBeenCalledOnce()
  })

  it("opens both words of two quick taps in annotation mode, where each is annotated", () => {
    const created = createLayer()
    layer = created.layer
    const block = document.querySelector("#a")!
    const end = markPagePanelOpen("annotationMode")
    const marks = [mark(), mark()]
    marks.forEach((marked, index) => {
      mocks.markAt = marked
      const at = { bubbles: true, cancelable: true, clientX: 20 + 25 * index, clientY: 20 }
      block.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerType: "touch" }))
      block.dispatchEvent(new MouseEvent("click", { ...at, detail: index + 1 }))
    })
    end()
    expect(created.host.onOpen.mock.calls.map(([opened]) => opened.mark)).toEqual(marks)
  })

  it("leaves a mouse's double click in annotation mode to the selection it makes", async () => {
    const created = createLayer()
    layer = created.layer
    mocks.markAt = mark()
    const block = document.querySelector("#a")!
    const end = markPagePanelOpen("annotationMode")
    for (const detail of [1, 2]) {
      const at = { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }
      block.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerType: "mouse" }))
      block.dispatchEvent(new MouseEvent("click", { ...at, detail }))
    }
    await vi.advanceTimersByTimeAsync(1_000)
    end()
    expect(created.host.onOpen).not.toHaveBeenCalled()
  })
})
