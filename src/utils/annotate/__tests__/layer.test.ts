// @vitest-environment jsdom
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import {
  ANNOTATION_LAYER_Z_INDEX,
  SELECTION_CONTENT_OVERLAY_LAYERS,
} from "@/utils/constants/selection-overlay-layers"
import {
  allocateGlossWidths,
  AnnotationLayer,
  getClipBox,
  isTextShownAt,
  mergeLineRects,
  toneForColor,
} from "../layer"
import {
  ANNOTATION_HOST_ATTRIBUTE,
  FINGER_BUTTON_END_PX,
  GLOSS_GAP_PX,
  UNDERLINE_OFFSET_PX,
} from "../styles"

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, width, height, right: left + width, bottom: top + height } as DOMRect
}

/** jsdom has no `Touch`. */
function touch(type: string, clientX: number, clientY: number, target: EventTarget = document) {
  const changedTouches = [{ identifier: 1, clientX, clientY }]
  target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { changedTouches }))
}

describe("mergeLineRects", () => {
  it("merges the fragments of one line and keeps lines apart", () => {
    const lines = mergeLineRects([
      rect(10, 0, 30, 18),
      rect(40, 1, 20, 16), // a bold fragment, slightly shorter
      rect(0, 0, 0, 18), // an empty boundary rect
      rect(0, 24, 50, 18),
    ])

    expect(lines).toEqual([
      { left: 10, right: 60, top: 0, bottom: 18 },
      { left: 0, right: 50, top: 24, bottom: 42 },
    ])
  })
})

describe("toneForColor", () => {
  it("tells light text (a dark page) from dark text", () => {
    expect(toneForColor("rgb(34, 34, 34)")).toBe("light")
    expect(toneForColor("rgb(227, 235, 232)")).toBe("dark")
    expect(toneForColor("rgba(255, 255, 255, 0.9)")).toBe("dark")
    expect(toneForColor("rgb(120 120 120 / 1)")).toBe("light")
    expect(toneForColor("oklch(0.9 0 0)")).toBe("light")
  })
})

describe("allocateGlossWidths", () => {
  it("lets a lone gloss have its natural width", () => {
    expect(allocateGlossWidths([{ center: 100, y: 20, natural: 60, wordWidth: 30 }])).toEqual([60])
  })

  it("is never narrower than its word, so a short meaning replaces the skeleton in place", () => {
    expect(allocateGlossWidths([{ center: 100, y: 20, natural: 18, wordWidth: 40 }])).toEqual([40])
    expect(allocateGlossWidths([{ center: 100, y: 20, natural: 0, wordWidth: 40 }])).toEqual([40])
  })

  it("shares the distance between neighbours on one line, less a gap", () => {
    const widths = allocateGlossWidths([
      { center: 100, y: 20, natural: 80, wordWidth: 30 },
      { center: 150, y: 20, natural: 80, wordWidth: 30 },
    ])
    // 50 apart, 6 of gap: each may take 44, and together they do not touch.
    expect(widths).toEqual([44, 44])
    expect(widths[0]! / 2 + widths[1]! / 2).toBeLessThanOrEqual(50 - 6)
  })

  it("ignores neighbours on other lines and never goes under the word", () => {
    const widths = allocateGlossWidths([
      { center: 100, y: 20, natural: 80, wordWidth: 30 },
      { center: 105, y: 44, natural: 80, wordWidth: 30 },
      { center: 110, y: 20, natural: 80, wordWidth: 30 },
    ])
    expect(widths[1]).toBe(80)
    expect(widths[0]).toBe(30)
    expect(widths[2]).toBe(30)
  })
})

describe("isTextShownAt", () => {
  afterEach(() => {
    Reflect.deleteProperty(document, "elementsFromPoint")
    document.body.innerHTML = ""
  })

  /** jsdom has no layout: what is at the point is given, topmost first. */
  function stack(...elements: Element[]) {
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => elements,
    })
  }

  function setup() {
    const block = document.createElement("p")
    const word = document.createElement("b")
    word.textContent = "Immersive Translate"
    block.append("An alternative to ", word)
    const header = document.createElement("header")
    const overlay = document.createElement("read-frog-selection")
    overlay.setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
    const layerHost = document.createElement("div")
    document.body.append(header, block, overlay, layerHost)
    const { body, documentElement: html } = document
    return { block, word, header, overlay, layerHost, body, html }
  }

  // Whether the extension's overlays are drawn over the layer is the
  // layer's to find out; here it is given.
  const drawnOver = () => true
  const drawnUnder = () => false

  it("shows text nothing covers", () => {
    const { block, word, layerHost, body, html } = setup()
    stack(word, block, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10, drawnOver)).toBe(true)
  })

  it("hides text the page paints over", () => {
    const { block, header, layerHost, body, html } = setup()
    stack(header, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10, drawnOver)).toBe(false)
  })

  it("looks through the extension's own overlays where they are drawn over the glosses", () => {
    const { block, word, overlay, layerHost, body, html } = setup()
    stack(overlay, word, block, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10, drawnOver)).toBe(true)
  })

  // A <body> with a stacking context of its own keeps the overlays under the
  // layer: a gloss shown there would be drawn over the popover's text.
  it("hides text under an overlay the glosses would be drawn over", () => {
    const { block, word, overlay, layerHost, body, html } = setup()
    stack(overlay, word, block, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10, drawnUnder)).toBe(false)
  })

  it("still hides text the page covers under an overlay", () => {
    const { block, header, overlay, layerHost, body, html } = setup()
    stack(overlay, header, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10, drawnOver)).toBe(false)
  })

  it("looks through the layer itself", () => {
    const { block, layerHost, body, html } = setup()
    stack(layerHost, block, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10, drawnOver)).toBe(true)
  })
})

describe("getClipBox", () => {
  afterEach(() => {
    document.body.innerHTML = ""
  })

  it("is what every box around the text that scrolls or cuts off leaves of it", () => {
    document.body.innerHTML = `
      <div id="app" style="overflow: hidden"><div id="pane" style="overflow-y: auto"><p>text</p></div></div>`
    document.querySelector("#app")!.getBoundingClientRect = () => rect(0, 0, 1000, 700)
    document.querySelector("#pane")!.getBoundingClientRect = () => rect(100, 50, 2000, 900)

    expect(getClipBox(document.querySelector("p")!)).toMatchObject({
      left: 0,
      top: 50,
      bottom: 700,
    })
  })

  it("has no end where only the page scrolls, so that its text off the window keeps its gloss", () => {
    document.body.style.overflow = "auto"
    document.body.innerHTML = "<p>text</p>"
    expect(getClipBox(document.querySelector("p")!)).toEqual({
      left: -Infinity,
      right: Infinity,
      top: -Infinity,
      bottom: Infinity,
    })
    document.body.removeAttribute("style")
  })
})

describe("AnnotationLayer", () => {
  let layer: AnnotationLayer | null = null

  afterEach(() => {
    layer?.dispose()
    layer = null
    document.body.innerHTML = ""
    document.body.removeAttribute("style")
  })

  /** Annotates "hello" in a new paragraph and returns the layer's host. */
  function mountLayer(onRemove = (_id: string) => {}) {
    const block = document.createElement("p")
    block.textContent = "hello world"
    document.body.append(block)
    const range = document.createRange()
    range.setStart(block.firstChild!, 0)
    range.setEnd(block.firstChild!, 5)
    layer = new AnnotationLayer({
      underlineInLayer: false,
      removeLabel: "Remove",
      onRemove,
    })
    layer.set(
      {
        id: "a",
        block,
        start: 0,
        end: 5,
        surface: "hello",
        sourceId: "manual",
        status: "ready",
        gloss: "你好",
        glossFits: true,
        createdAt: 0,
      },
      range,
    )
    return document.querySelector<HTMLElement>(`[${ANNOTATION_HOST_ATTRIBUTE}]`)
  }

  it("draws the glosses under every layer of the selection UI, the popover included", () => {
    for (const overlay of Object.values(SELECTION_CONTENT_OVERLAY_LAYERS)) {
      expect(ANNOTATION_LAYER_Z_INDEX).toBeLessThan(Number(overlay.replace(/^z-/, "")))
    }

    const host = mountLayer()
    expect(host?.style.getPropertyValue("z-index")).toBe(String(ANNOTATION_LAYER_Z_INDEX))
  })

  // Outside <body>: an editor in a frame whose <body> is editable saves
  // what is in it, and a positioned <body> that clips its overflow would cut
  // the glosses off.
  it("mounts under <html>, outside the page's <body>", () => {
    expect(mountLayer()?.parentElement).toBe(document.documentElement)
  })

  describe("laid out", () => {
    afterEach(() => {
      Reflect.deleteProperty(Range.prototype, "getClientRects")
      Reflect.deleteProperty(document, "elementsFromPoint")
      vi.restoreAllMocks()
    })

    /**
     * jsdom has no layout. The host is at (10, 20) on screen; its probe,
     * 100px a side, measures `100 * scale`. "hello" is 60 wide, its line
     * ends at 80; its meaning is 30 wide. What is at a point is `atPoint`.
     */
    function layOut(
      scale: number,
      atPoint: (block: Element, host: Element) => Element[],
      onRemove?: (id: string) => void,
    ) {
      const word = rect(40, 50, 60, 30)
      Object.defineProperty(Range.prototype, "getClientRects", {
        configurable: true,
        value: () => [word],
      })
      const host = mountLayer(onRemove)!
      const block = document.querySelector("p")!
      Object.defineProperty(document, "elementsFromPoint", {
        configurable: true,
        value: () => atPoint(block, host),
      })
      const root = host.shadowRoot!
      vi.spyOn(host, "getBoundingClientRect").mockReturnValue(rect(10, 20, 0, 0))
      vi.spyOn(root.querySelector(".probe")!, "getBoundingClientRect").mockReturnValue(
        rect(10, 20 - 100 * scale, 100 * scale, 100 * scale),
      )
      vi.spyOn(block, "getBoundingClientRect").mockReturnValue(rect(10, 20, 600, 100))
      vi.spyOn(root.querySelector(".t")!, "getBoundingClientRect").mockReturnValue(
        rect(0, 0, 30, 20),
      )
      layer!.relayout()
      return root
    }

    it("keeps the button a finger brought out until a tap elsewhere, and removes only under it", () => {
      vi.useFakeTimers()
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const onRemove = vi.fn<(id: string) => void>()
      const root = layOut(1, (block) => [block], onRemove)
      const remove = root.querySelector<HTMLElement>(".x")!
      vi.spyOn(remove, "getBoundingClientRect").mockReturnValue(rect(90, 80, 30, 30))
      const isOut = () => root.querySelector(".a")!.classList.contains("hover")
      /**
       * With touch events alone, all that Edge for Android sends after a zoom. Its click goes to the
       * button, as it does where that came out under the finger.
       */
      const tap = (x: number, y: number) => {
        touch("touchstart", x, y)
        touch("touchend", x, y)
        document.dispatchEvent(new MouseEvent("mouseup", { clientX: x, clientY: y }))
        remove.dispatchEvent(new MouseEvent("click", { detail: 1 }))
        vi.advanceTimersByTime(1000)
      }

      // A scroll or a hold that ends on the word.
      touch("touchstart", 60, 300)
      touch("touchend", 60, 60)
      expect(isOut()).toBe(false)

      tap(60, 60)
      expect(isOut()).toBe(true)
      expect(onRemove).not.toHaveBeenCalled()

      tap(400, 400)
      expect(isOut()).toBe(false)

      // Just under the word's end, where the button comes out.
      tap(95, 81)
      expect(isOut()).toBe(true)
      expect(onRemove).not.toHaveBeenCalled()

      tap(100, 90)
      expect(onRemove).toHaveBeenCalledExactlyOnceWith("a")
    })

    it("keeps the button in at a tap on a window of ours over the word", () => {
      const root = layOut(1, (block) => [block])
      const ours = document.body.appendChild(document.createElement("div"))
      ours.setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
      const tapIt = (on: Element) => {
        document.elementFromPoint = () => on
        touch("touchstart", 60, 60, ours)
        touch("touchend", 60, 60, ours)
        ours.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }))
        return root.querySelector(".a")!.classList.contains("hover")
      }
      onTestFinished(() => {
        Reflect.deleteProperty(document, "elementFromPoint")
      })
      expect(tapIt(ours)).toBe(false)
      // Firefox tells of a finger beside it as on it.
      expect(tapIt(document.body)).toBe(true)
    })

    it("removes for a key and a mouse too, after a finger was elsewhere on the page", () => {
      const onRemove = vi.fn<(id: string) => void>()
      const root = layOut(1, (block) => [block], onRemove)
      touch("touchstart", 400, 400)
      const click = (detail: number) =>
        root.querySelector(".x")!.dispatchEvent(new MouseEvent("click", { detail }))
      click(0)
      expect(onRemove).toHaveBeenCalledExactlyOnceWith("a")

      // And for a tablet's mouse, which has no touch of its own.
      click(1)
      expect(onRemove).toHaveBeenCalledOnce()
      document.dispatchEvent(Object.assign(new MouseEvent("pointerdown"), { pointerType: "mouse" }))
      click(1)
      expect(onRemove).toHaveBeenCalledTimes(2)
    })

    it("keeps a finger's button within the page, which it would widen", () => {
      vi.stubGlobal("navigator", {
        userAgent: "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0",
      })
      onTestFinished(() => {
        vi.unstubAllGlobals()
      })
      // The word ends at 100, its meaning at 85.
      const placeIn = (pageWidth: number) => {
        vi.spyOn(document.documentElement, "getBoundingClientRect").mockReturnValue(
          rect(0, 0, pageWidth, 800),
        )
        const button = layOut(1, (block) => [block]).querySelector<HTMLElement>(".x")!
        const x = Number(/translate\(([\d.]+)px/.exec(button.style.transform)![1])
        layer!.dispose()
        document.body.innerHTML = ""
        return 10 + x + FINGER_BUTTON_END_PX
      }
      expect(placeIn(392)).toBe(85 + 2 + FINGER_BUTTON_END_PX)
      expect(placeIn(104)).toBe(104)
      // Text off the page's edge has widened it already.
      expect(placeIn(60)).toBe(100)
    })

    // A `zoom: 1.5` or `transform: scale(1.5)` on <html> magnifies the layer
    // too: offsets measured on screen and written as they are would land
    // half as far again from the host as the word is.
    it("writes the offsets from the word in the layer's own px", () => {
      const root = layOut(1.5, (block) => [block])

      // 30 and 60 px on screen from the host: 20 and 40 of the layer's own.
      const underline = root.querySelector<HTMLElement>(".u")!
      expect(underline.style.width).toBe("40px")
      expect(underline.style.transform).toBe(`translate(20px, ${40 + UNDERLINE_OFFSET_PX - 1}px)`)
      // The meaning is narrower than the word, so the gloss is the word's width.
      const gloss = root.querySelector<HTMLElement>(".g")!
      expect(gloss.style.width).toBe("40px")
      expect(gloss.style.transform).toBe(
        `translate(20px, ${40 + UNDERLINE_OFFSET_PX + GLOSS_GAP_PX + 1}px)`,
      )
    })

    // The selection popover covers "hello". The layer's hit probe, while it
    // is on, comes up under the popover where the popover is drawn over the
    // layer, and over it where a <body> with a stacking context of its own
    // keeps the popover under the layer.
    function covered(layerOnTop: boolean) {
      const overlay = document.createElement("read-frog-selection")
      overlay.setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
      document.body.append(overlay)
      return layOut(1, (block, host) => {
        if (!host.shadowRoot!.querySelector(".hit")!.classList.contains("on")) {
          return [overlay, block]
        }
        return layerOnTop ? [host, overlay, block] : [overlay, host, block]
      })
    }

    it("leaves a covered gloss to the popover drawn over it", () => {
      const root = covered(false)
      expect(root.querySelector<HTMLElement>(".g")!.style.display).toBe("")
      expect(root.querySelector(".hit")!.classList.contains("on")).toBe(false)
    })

    it("hides a covered gloss that would be drawn over the popover", () => {
      const root = covered(true)
      expect(root.querySelector<HTMLElement>(".g")!.style.display).toBe("none")
      expect(root.querySelector(".hit")!.classList.contains("on")).toBe(false)
    })
  })
})
