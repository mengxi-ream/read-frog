// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import {
  ANNOTATION_LAYER_Z_INDEX,
  SELECTION_CONTENT_OVERLAY_LAYERS,
} from "@/utils/constants/selection-overlay-layers"
import {
  allocateGlossWidths,
  AnnotationLayer,
  isTextShownAt,
  mergeLineRects,
  toneForColor,
} from "../layer"
import { ANNOTATION_HOST_ATTRIBUTE, GLOSS_GAP_PX, UNDERLINE_OFFSET_PX } from "../styles"

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, width, height, right: left + width, bottom: top + height } as DOMRect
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

  it("shows text nothing covers", () => {
    const { block, word, layerHost, body, html } = setup()
    stack(word, block, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10)).toBe(true)
  })

  it("hides text the page paints over", () => {
    const { block, header, layerHost, body, html } = setup()
    stack(header, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10)).toBe(false)
  })

  it("looks through the extension's own overlays, which are drawn over the glosses", () => {
    const { block, word, overlay, layerHost, body, html } = setup()
    stack(overlay, word, block, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10)).toBe(true)
  })

  it("still hides text the page covers under an overlay", () => {
    const { block, header, overlay, layerHost, body, html } = setup()
    stack(overlay, header, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10)).toBe(false)
  })

  it("looks through the layer itself", () => {
    const { block, layerHost, body, html } = setup()
    stack(layerHost, block, body, html)
    expect(isTextShownAt(block, layerHost, 10, 10)).toBe(true)
  })

  it("counts a point off the viewport as shown", () => {
    const { block, layerHost } = setup()
    stack()
    expect(isTextShownAt(block, layerHost, -10, -10)).toBe(true)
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
  function mountLayer() {
    const block = document.createElement("p")
    block.textContent = "hello world"
    document.body.append(block)
    const range = document.createRange()
    range.setStart(block.firstChild!, 0)
    range.setEnd(block.firstChild!, 5)
    layer = new AnnotationLayer({
      underlineInLayer: false,
      removeLabel: "Remove",
      onRemove: () => {},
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

  // In one stacking context with the overlays, whatever <body> does: from
  // <html>, a <body> that makes its own stacking context would sit wholly
  // under the layer, the popover with it.
  it("mounts in <body>, beside the extension's overlays", () => {
    expect(mountLayer()?.parentElement).toBe(document.body)
  })

  it("waits under <html> while <body> does not render, as the overlays do", () => {
    document.body.style.display = "none"
    expect(mountLayer()?.parentElement).toBe(document.documentElement)
  })

  // An editor in a frame whose <body> is editable (TinyMCE, CKEditor 4)
  // saves whatever is in <body>: the layer would go out with the post.
  it("stays out of a <body> the user edits", () => {
    // jsdom does not work out isContentEditable; a browser does, for a
    // contenteditable <body> and for designMode alike.
    Object.defineProperty(document.body, "isContentEditable", {
      configurable: true,
      value: true,
    })
    try {
      expect(mountLayer()?.parentElement).toBe(document.documentElement)
    } finally {
      Reflect.deleteProperty(document.body, "isContentEditable")
    }
  })

  // Inside <body>, a `zoom: 1.5` or `transform: scale(1.5)` there magnifies
  // the layer too: offsets measured on screen and written as they are would
  // land half as far again from the host as the word is.
  describe("on a page that zooms <body>", () => {
    afterEach(() => {
      Reflect.deleteProperty(Range.prototype, "getClientRects")
      Reflect.deleteProperty(document, "elementsFromPoint")
      vi.restoreAllMocks()
    })

    it("writes the offsets from the word in the layer's own px", () => {
      // jsdom has no layout. The host is at (10, 20) on screen; the probe,
      // 100px a side, measures 150. "hello" is 60 wide, its line ends at 80.
      const word = rect(40, 50, 60, 30)
      Object.defineProperty(Range.prototype, "getClientRects", {
        configurable: true,
        value: () => [word],
      })
      const host = mountLayer()!
      const block = document.querySelector("p")!
      Object.defineProperty(document, "elementsFromPoint", {
        configurable: true,
        value: () => [block],
      })
      const root = host.shadowRoot!
      vi.spyOn(host, "getBoundingClientRect").mockReturnValue(rect(10, 20, 0, 0))
      vi.spyOn(root.querySelector(".probe")!, "getBoundingClientRect").mockReturnValue(
        rect(10, -130, 150, 150),
      )
      vi.spyOn(block, "getBoundingClientRect").mockReturnValue(rect(10, 20, 600, 100))
      vi.spyOn(root.querySelector(".t")!, "getBoundingClientRect").mockReturnValue(
        rect(0, 0, 30, 20),
      )

      layer!.relayout()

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
  })
})
