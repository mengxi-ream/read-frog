// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  SELECTION_CONTEXT_CHAR_LIMIT,
  toSelectionPromptContext,
} from "@/utils/prompts/selection-context"
import { readPdfTextLayerSelection } from "../pdf-text-layer"
import { buildContextSnapshot, readSelectionSnapshot } from "../utils"

interface FixtureLine {
  /** The line's runs, each a <span> of its own, as pdf.js draws them. */
  runs: string | string[]
  x: number
  y: number
  /** Font size: the height of the line's box. */
  size?: number
  turned?: boolean
}

interface LayerOptions {
  className?: string
  absolute?: boolean
  layerStyle?: string
}

// jsdom lays nothing out, so each run gets the box pdf.js would give it: as tall
// as its font size and half a font size wide per character.
function mockBox(element: Element, left: number, top: number, width: number, height: number) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  })
}

// A pdf.js text layer: one absolutely positioned span per run, and a <br>
// after each line.
function renderTextLayer(
  lines: FixtureLine[],
  { className = "textLayer", absolute = true, layerStyle }: LayerOptions = {},
) {
  const page = document.createElement("div")
  page.className = "page"
  const layer = document.createElement("div")
  layer.className = className
  if (layerStyle) {
    layer.setAttribute("style", layerStyle)
  }

  for (const line of lines) {
    const size = line.size ?? 10
    let left = line.x
    for (const text of [line.runs].flat()) {
      const span = document.createElement("span")
      span.setAttribute("role", "presentation")
      span.textContent = text
      if (absolute) {
        span.style.position = "absolute"
      }
      if (line.turned) {
        span.style.setProperty("--rotate", "90deg")
      }
      const width = text.length * size * 0.5
      mockBox(span, left, line.y, width, size)
      layer.append(span)
      left += width
    }
    const br = document.createElement("br")
    br.setAttribute("role", "presentation")
    layer.append(br)
  }

  page.append(layer)
  document.body.append(page)
  return layer
}

function findText(needle: string, occurrence = 0) {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let seen = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text
    for (let at = text.data.indexOf(needle); at >= 0; at = text.data.indexOf(needle, at + 1)) {
      if (seen++ === occurrence) {
        return { node: text, offset: at }
      }
    }
  }
  throw new Error(`"${needle}" is not on the page`)
}

// From the start of `from` to the end of `to`.
function rangeBetween(from: string, to = from) {
  const start = findText(from)
  const end = findText(to)
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset + to.length)
  return range
}

function read(from: string, to = from) {
  return readPdfTextLayerSelection([rangeBetween(from, to)])
}

// One column of a paper: a heading, a paragraph with a word broken at a line
// end, an indented paragraph, and a footnote at the foot in smaller type.
const PAPER: FixtureLine[] = [
  { runs: "Abstract", x: 100, y: 0, size: 12 },
  { runs: "Deeper neural networks are more difficult to train.", x: 50, y: 20 },
  { runs: ["We present a residual learning framework ", "to ease training."], x: 50, y: 32 },
  { runs: "We explicitly reformulate the layers as learn-", x: 50, y: 44 },
  { runs: "ing residual functions of the layer inputs.", x: 50, y: 56 },
  { runs: "Deep networks have led to a series of breakthroughs", x: 62, y: 68 },
  { runs: "for image classification.", x: 50, y: 80 },
  { runs: "1 https://example.com/note", x: 50, y: 300, size: 8 },
]
const ABSTRACT =
  "Deeper neural networks are more difficult to train. We present a residual learning framework to ease training. We explicitly reformulate the layers as learning residual functions of the layer inputs."
const INTRODUCTION = "Deep networks have led to a series of breakthroughs for image classification."

// The top of the next column, which pdf.js lays out after the footnote.
const NEXT_COLUMN: FixtureLine[] = [
  { runs: "greatly benefited from very deep models.", x: 400, y: 0 },
  { runs: "Is learning better networks as easy as", x: 400, y: 12 },
]
const NEXT_COLUMN_PARAGRAPH =
  "greatly benefited from very deep models. Is learning better networks as easy as"

const CHINESE: FixtureLine[] = [
  { runs: "我们提出了一个概念简单、灵活且通用的目标实例分", x: 50, y: 0 },
  { runs: "割框架。该方法能高效地检测图像中的目标。", x: 50, y: 12 },
]
const CHINESE_PARAGRAPH =
  "我们提出了一个概念简单、灵活且通用的目标实例分割框架。该方法能高效地检测图像中的目标。"

afterEach(() => {
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("readPdfTextLayerSelection", () => {
  it("reads a word's paragraph from the lines around it", () => {
    renderTextLayer(PAPER)

    expect(read("reformulate")).toEqual({ text: "reformulate", paragraphs: [ABSTRACT] })
  })

  it("mends a word broken at the end of a line", () => {
    renderTextLayer(PAPER)

    expect(read("reformulate", "ing residual")).toEqual({
      text: "reformulate the layers as learning residual",
      paragraphs: [ABSTRACT],
    })
  })

  it("joins Chinese lines with nothing between them", () => {
    renderTextLayer(CHINESE)

    expect(read("目标实例分", "割框架")).toEqual({
      text: "目标实例分割框架",
      paragraphs: [CHINESE_PARAGRAPH],
    })
  })

  it("starts a paragraph at a change of size, an indent and a wide gap", () => {
    renderTextLayer(PAPER)

    expect(read("Abstract", "Deeper")).toEqual({
      text: "Abstract\n\nDeeper",
      paragraphs: ["Abstract", ABSTRACT],
    })
    expect(read("layer inputs.", "Deep networks")).toEqual({
      text: "layer inputs.\n\nDeep networks",
      paragraphs: [ABSTRACT, INTRODUCTION],
    })
    expect(read("image classification.", "1 https")?.paragraphs).toEqual([
      INTRODUCTION,
      "1 https://example.com/note",
    ])
  })

  it("keeps the selection in its context across paragraphs, for the prompt to use", () => {
    renderTextLayer(PAPER)
    const english = read("layer inputs.", "Deep networks")
    renderTextLayer([
      { runs: "第一段的最后一句话。", x: 50, y: 400 },
      { runs: "第二段从这里开始。", x: 62, y: 412 },
    ])
    const chinese = read("最后一句话。", "第二段")

    for (const reading of [english, chinese]) {
      expect(reading).not.toBeNull()
      expect(toSelectionPromptContext(reading?.paragraphs, reading?.text ?? "")).toBeDefined()
    }
  })

  it("leaves out lines of another size that a drag into the next column sweeps up", () => {
    renderTextLayer([...PAPER, ...NEXT_COLUMN])

    expect(read("image classification.", "greatly benefited")).toEqual({
      text: "image classification.\n\ngreatly benefited",
      paragraphs: [INTRODUCTION, NEXT_COLUMN_PARAGRAPH],
    })
  })

  it("reads a selection from one page into the next", () => {
    renderTextLayer(PAPER)
    renderTextLayer(NEXT_COLUMN)

    expect(read("image classification.", "greatly benefited")).toEqual({
      text: "image classification.\n\ngreatly benefited",
      paragraphs: [INTRODUCTION, NEXT_COLUMN_PARAGRAPH],
    })
  })

  it("passes over a page in between whose text pdf.js hasn't laid out yet", () => {
    renderTextLayer(PAPER)
    renderTextLayer([])
    renderTextLayer(NEXT_COLUMN)

    expect(read("image classification.", "greatly benefited")?.paragraphs).toEqual([
      INTRODUCTION,
      NEXT_COLUMN_PARAGRAPH,
    ])
  })

  it("leaves out the hyphen of a selection that ends on a broken word", () => {
    renderTextLayer(PAPER)
    const reading = read("as learn-")

    expect(reading?.text).toBe("as learn")
    expect(toSelectionPromptContext(reading?.paragraphs, reading?.text ?? "")).toBeDefined()
  })

  it("keeps a hyphen that doesn't break a word", () => {
    renderTextLayer([
      { runs: "a well-known result of the state-", x: 50, y: 0 },
      { runs: "Of-The-Art method", x: 50, y: 12 },
    ])

    expect(read("well-known", "Of-The")?.text).toBe("well-known result of the state- Of-The")
  })

  it("folds ligatures and Kangxi radicals into the characters they stand for", () => {
    renderTextLayer([{ runs: "We ﬁnd that ⽤户 ﬂows", x: 50, y: 0 }])

    expect(read("We", "ﬂows")?.text).toBe("We find that 用户 flows")
  })

  it("reads the control characters BabelDOC puts around Latin terms as spaces", () => {
    renderTextLayer([{ runs: "我们用\u0003Faster R-CNN\u0003检测图像中的目标。", x: 50, y: 0 }])
    const reading = read("用", "检测")

    expect(reading).toEqual({
      text: "用 Faster R-CNN 检测",
      paragraphs: ["我们用 Faster R-CNN 检测图像中的目标。"],
    })
    expect(toSelectionPromptContext(reading?.paragraphs, reading?.text ?? "")).toBeDefined()
  })

  it("cuts a paragraph too long for a prompt to the lines around the selection", () => {
    const lines = Array.from({ length: 60 }, (_, index) => ({
      runs: `Reference ${String(index).padStart(2, "0")} has a title, authors and a year.`,
      x: 50,
      y: index * 12,
    }))
    renderTextLayer(lines)
    const reading = read("Reference 55")
    const paragraph = reading?.paragraphs[0] ?? ""

    expect(reading?.paragraphs).toHaveLength(1)
    expect(paragraph.length).toBeLessThanOrEqual(SELECTION_CONTEXT_CHAR_LIMIT)
    expect(paragraph).toContain("Reference 59")
    expect(paragraph).not.toContain("Reference 00")
    expect(toSelectionPromptContext(reading?.paragraphs, "Reference 55")).toBeDefined()
  })

  it("leaves out runs drawn at an angle", () => {
    renderTextLayer([
      { runs: "arXiv:1512.03385v1 [cs.CV] 10 Dec 2015", x: 10, y: 0, size: 20, turned: true },
      ...PAPER,
    ])

    expect(read("reformulate")).toEqual({ text: "reformulate", paragraphs: [ABSTRACT] })
    expect(read("arXiv")).toBeNull()
  })

  describe("leaves to the DOM reading", () => {
    it("a selection outside any text layer", () => {
      renderTextLayer(PAPER, { className: "page-text" })

      expect(read("reformulate")).toBeNull()
    })

    it("a selection with one end outside the text layer", () => {
      document.body.innerHTML = "<p>Before the page</p>"
      renderTextLayer(PAPER)

      expect(read("Before", "reformulate")).toBeNull()
    })

    it("a text layer whose runs aren't positioned", () => {
      renderTextLayer(PAPER, { absolute: false })

      expect(read("reformulate")).toBeNull()
    })

    it("a page shown turned", () => {
      renderTextLayer(PAPER, { layerStyle: "transform: rotate(90deg)" })

      expect(read("reformulate")).toBeNull()
    })

    it("a text layer with no layout", () => {
      renderTextLayer(PAPER)
      vi.restoreAllMocks()

      expect(read("reformulate")).toBeNull()
    })
  })
})

describe("selections in a pdf.js text layer", () => {
  function select(from: string, to = from) {
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(rangeBetween(from, to))
    return selection
  }

  it("reads the snapshot's text and its context from the text layer", () => {
    renderTextLayer(PAPER)
    const snapshot = readSelectionSnapshot(select("reformulate", "ing residual"))

    expect(snapshot?.text).toBe("reformulate the layers as learning residual")
    expect(buildContextSnapshot(snapshot)).toEqual({ text: ABSTRACT, paragraphs: [ABSTRACT] })
  })

  it("reads positioned text outside a text layer as the browser does", () => {
    renderTextLayer(PAPER, { className: "page-text" })
    const selection = select("reformulate", "ing residual")

    expect(readSelectionSnapshot(selection)?.text).toBe(selection?.toString().trim())
  })
})
