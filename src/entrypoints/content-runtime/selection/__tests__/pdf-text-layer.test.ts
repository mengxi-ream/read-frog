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
  /** The angle pdf.js draws the line at, as its --rotate property. */
  rotate?: string
  dir?: "rtl"
}

interface LayerOptions {
  className?: string
  absolute?: boolean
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
  { className = "textLayer", absolute = true }: LayerOptions = {},
) {
  const page = document.createElement("div")
  page.className = "page"
  const layer = document.createElement("div")
  layer.className = className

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
      if (line.rotate) {
        span.style.setProperty("--rotate", line.rotate)
      }
      span.dir = line.dir ?? "ltr"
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

// jsdom gives a layer's transform back as it was written, where a browser
// gives the matrix it computes.
function mockLayerTransform(layer: Element, transform: string) {
  const getComputedStyle = window.getComputedStyle.bind(window)
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudoElement) => {
    const style = getComputedStyle(element, pseudoElement)
    if (element === layer) {
      Object.defineProperty(style, "transform", { value: transform })
    }
    return style
  })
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
// The same lines at the top of the next page, below this one.
const NEXT_PAGE: FixtureLine[] = NEXT_COLUMN.map((line) => ({ ...line, x: 50, y: line.y + 1000 }))

// arXiv's stamp in the left margin of a paper's first page.
const ARXIV_STAMP: FixtureLine = {
  runs: "arXiv:1512.03385v1 [cs.CV] 10 Dec 2015",
  x: 10,
  y: 0,
  size: 20,
  rotate: "-90deg",
}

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

  it("leaves out smaller lines and text turned round that a drag into the next column sweeps up", () => {
    // A plot at the top of the next column, which pdf.js lays out before that
    // column's text: a label under it, and one up its side. The column's text
    // starts with a heading, above the foot of the column the drag starts in.
    renderTextLayer([
      ...PAPER.map((line) => ({ ...line, y: line.y + 400 })),
      { runs: "iter. (1e4)", x: 486, y: 103, size: 7 },
      { runs: "training error (%)", x: 421, y: 23, size: 7, rotate: "-90deg" },
      { runs: "2. Related Work", x: 400, y: 125, size: 12 },
      ...NEXT_COLUMN.map((line) => ({ ...line, y: line.y + 150 })),
    ])

    expect(read("image classification.", "greatly benefited")).toEqual({
      text: "image classification.\n\n2. Related Work\n\ngreatly benefited",
      paragraphs: [INTRODUCTION, "2. Related Work", NEXT_COLUMN_PARAGRAPH],
    })
  })

  it("leaves out a paragraph in smaller type whole, though one of its lines is about the size of the text", () => {
    // The foot of a table and its caption, which the rules read as one
    // paragraph: a number set a little larger than the rest, about the size of
    // the text, then a row and the caption in smaller type.
    renderTextLayer([
      ...PAPER.slice(0, -1),
      { runs: "64.2", x: 200, y: 200, size: 9 },
      { runs: "Mask R-CNN, keypoint & mask 52.0 45.1 64.7", x: 100, y: 210, size: 8 },
      {
        runs: "Table 5: Multi-task learning of boxes, masks and keypoints.",
        x: 50,
        y: 220,
        size: 8,
      },
      ...PAPER.slice(-1),
    ])
    renderTextLayer(NEXT_PAGE)
    const reading = read("image classification.", "greatly benefited")

    expect(reading).toEqual({
      text: "image classification.\n\ngreatly benefited",
      paragraphs: [INTRODUCTION, NEXT_COLUMN_PARAGRAPH],
    })
    expect(toSelectionPromptContext(reading?.paragraphs, reading?.text ?? "")).toBeDefined()
  })

  it("keeps smaller text that a drag into the next page has text above and below", () => {
    // Code between two paragraphs, a footnote at the foot of the page and the
    // page number centred under it, as LaTeX sets them. Then a formula's
    // fraction, in smaller type, between two lines of the next page.
    renderTextLayer([
      { runs: "The algorithm is as follows.", x: 50, y: 0 },
      { runs: "for i in range(n): step(i)", x: 62, y: 14, size: 8 },
      { runs: "Then we evaluate it on the test set.", x: 50, y: 28 },
      { runs: "1 https://example.com/note", x: 50, y: 300, size: 8 },
      { runs: "1", x: 100, y: 330 },
    ])
    renderTextLayer([
      { runs: "greatly benefited from very deep models,", x: 50, y: 1000 },
      { runs: "1/√dk", x: 150, y: 1014, size: 7 },
      { runs: "as the scaled dot product shows.", x: 50, y: 1026 },
    ])

    expect(read("The algorithm", "as the scaled")).toEqual({
      text: "The algorithm is as follows.\n\nfor i in range(n): step(i)\n\nThen we evaluate it on the test set.\n\n1\n\ngreatly benefited from very deep models,\n\n1/√dk\n\nas the scaled",
      paragraphs: [
        "The algorithm is as follows.",
        "for i in range(n): step(i)",
        "Then we evaluate it on the test set.",
        "1",
        "greatly benefited from very deep models,",
        "1/√dk",
        "as the scaled dot product shows.",
      ],
    })
  })

  it("leaves out a figure at the head of the next page, but not one between two captions", () => {
    // Two figures at the head of the next page, each over its caption, which
    // is set a little smaller than the text. Nothing is above the first
    // figure. The second has a caption above and below it, and a caption is
    // about the size of the text, so it stays, as code between two
    // paragraphs does.
    renderTextLayer(PAPER.slice(0, -1))
    renderTextLayer([
      { runs: "0 10 20", x: 60, y: 1000, size: 6 },
      { runs: "Figure 1: Training error.", x: 50, y: 1010, size: 9 },
      { runs: "iter. (1e4)", x: 60, y: 1030, size: 6 },
      { runs: "Figure 2: Test error.", x: 50, y: 1040, size: 9 },
    ])

    expect(read("image classification.", "Test error.")?.text).toBe(
      "image classification.\n\nFigure 1: Training error.\n\niter. (1e4)\n\nFigure 2: Test error.",
    )
  })

  it("keeps a paragraph a translation set smaller in a drag into the next column", () => {
    // BabelDOC sets each translated paragraph as small as it needs to fit the
    // box of the original, so the text of one column comes in many sizes. The
    // next column starts with a figure's label and its caption, and the text
    // under them with the paragraph set smallest.
    renderTextLayer([
      { runs: "我们采用以图像为中心的训练方式，图像会调整大小。", x: 50, y: 500, size: 12.5 },
      { runs: "1.00", x: 330, y: 50, size: 6.5 },
      { runs: "图 3. 头部架构：我们扩展了两个现有的头部。", x: 300, y: 70, size: 11 },
      { runs: "N 对于 C4 主干网络为 64，对于 FPN 为 512。", x: 300, y: 100, size: 10.5 },
      { runs: "RPN 锚框涵盖 5 种尺度和 3 种宽高比。", x: 300, y: 120, size: 12 },
    ])

    expect(read("我们采用", "RPN 锚框")?.text).toBe(
      "我们采用以图像为中心的训练方式，图像会调整大小。\n\n图 3. 头部架构：我们扩展了两个现有的头部。\n\nN 对于 C4 主干网络为 64，对于 FPN 为 512。\n\nRPN 锚框",
    )
  })

  it("keeps the text between two headings in larger type that a drag into the next page starts and ends on", () => {
    // A section from its heading to the next one, both set larger than the
    // text of the section on either page.
    renderTextLayer([{ runs: "2. Related Work", x: 50, y: 0, size: 12 }, ...PAPER.slice(1, -1)])
    renderTextLayer([...NEXT_PAGE, { runs: "3. Method", x: 50, y: 1040, size: 12 }])

    expect(read("2. Related Work", "3. Method")?.text).toBe(
      `2. Related Work\n\n${ABSTRACT}\n\n${INTRODUCTION}\n\n${NEXT_COLUMN_PARAGRAPH}\n\n3. Method`,
    )
  })

  it("keeps smaller text between paragraphs of a column that a drag into the next page passes over", () => {
    // The drag takes in the page's second column whole, and the text there,
    // with code between two paragraphs, is lined up with neither end.
    renderTextLayer([
      ...PAPER.slice(1, -1),
      { runs: "We write the method out as code,", x: 400, y: 0 },
      { runs: "a loop over the steps of training:", x: 400, y: 12 },
      { runs: "for i in range(n): step(i)", x: 412, y: 26, size: 8 },
      { runs: "Then we evaluate the network on", x: 400, y: 40 },
      { runs: "the test set of the benchmark.", x: 400, y: 52 },
    ])
    renderTextLayer(NEXT_PAGE)

    expect(read("image classification.", "greatly benefited")?.text).toBe(
      "image classification.\n\nWe write the method out as code, a loop over the steps of training:\n\nfor i in range(n): step(i)\n\nThen we evaluate the network on the test set of the benchmark.\n\ngreatly benefited",
    )
  })

  it("keeps a paragraph a translation set smaller at the foot of a column, but not the footnote under it", () => {
    // The paragraph set smallest is the last of its column, and lined up with
    // the text on both sides. So is the footnote under it, which starts with
    // its number raised.
    renderTextLayer([
      { runs: "我们在训练时采用以图像为中心的采样方式，", x: 50, y: 0, size: 12 },
      { runs: "每张图像都会调整大小，使其短边为八百像素。", x: 50, y: 14, size: 12 },
      { runs: "值得注意的是，与常用的网络相比，我们的模型使用了", x: 50, y: 40 },
      { runs: "更少的滤波器，复杂度也更低，只有其百分之十八。", x: 50, y: 52 },
      { runs: "1", x: 50, y: 297, size: 6 },
      { runs: "代码与训练日志见 https://example.com/code", x: 53, y: 300, size: 8 },
      { runs: "，其中也列出了每一轮训练所用的全部超参数。", x: 50, y: 310, size: 8 },
      { runs: "这一设计使网络在加深时仍然易于优化，", x: 250, y: 0, size: 12 },
      { runs: "并且能从显著增加的深度中获得准确率。", x: 250, y: 14, size: 12 },
    ])

    expect(read("每张图像", "这一设计")?.text).toBe(
      "每张图像都会调整大小，使其短边为八百像素。\n\n值得注意的是，与常用的网络相比，我们的模型使用了更少的滤波器，复杂度也更低，只有其百分之十八。\n\n这一设计",
    )
  })

  it("keeps the indented first line of a paragraph a translation set smaller, alone at the foot of a column", () => {
    // The paragraph goes on in the next column, so all the first column has of
    // it is its first line, indented by more than a character of the text.
    renderTextLayer([
      { runs: "我们在训练时采用以图像为中心的采样方式，", x: 50, y: 100, size: 12 },
      { runs: "每张图像都会调整大小，使其短边为八百像素。", x: 50, y: 114, size: 12 },
      { runs: "此外，我们将三十四层网络中的每个两层模块替换为", x: 66, y: 140 },
      { runs: "一个三层瓶颈模块，从而得到一个五十层的", x: 250, y: 0 },
      { runs: "网络。我们使用选项二来增加维度。", x: 250, y: 12 },
      { runs: "该模型有三十八亿次浮点运算，比此前", x: 250, y: 30, size: 12 },
      { runs: "最好的模型都要少，准确率却更高。", x: 250, y: 44, size: 12 },
    ])

    expect(read("每张图像", "该模型")?.text).toBe(
      "每张图像都会调整大小，使其短边为八百像素。\n\n此外，我们将三十四层网络中的每个两层模块替换为\n\n一个三层瓶颈模块，从而得到一个五十层的网络。我们使用选项二来增加维度。\n\n该模型",
    )
  })

  it("keeps a paragraph in smaller type lined up with the text whose first line holds a fraction", () => {
    // The fraction's denominator is set below the line, but what comes before
    // it isn't raised, as a footnote's number is.
    renderTextLayer([
      { runs: "We train the network for many", x: 50, y: 0 },
      { runs: "epochs with a falling rate.", x: 50, y: 12 },
      { runs: "Each step costs 1/", x: 50, y: 30, size: 8 },
      { runs: "n", x: 122, y: 34.7, size: 5.6 },
      { runs: " of a full epoch,", x: 124.8, y: 30, size: 8 },
      { runs: "and the rate falls as it goes.", x: 50, y: 40, size: 8 },
      { runs: "Then we evaluate the network", x: 250, y: 0 },
      { runs: "on the test set of the benchmark.", x: 250, y: 12 },
    ])

    expect(read("epochs", "Then we evaluate")?.text).toBe(
      "epochs with a falling rate.\n\nEach step costs 1/n of a full epoch, and the rate falls as it goes.\n\nThen we evaluate",
    )
  })

  it("keeps a caption a translation set smaller across both columns of the next page", () => {
    // The caption of a figure as wide as the page, lined up on the left with
    // the first column's text and on the right with the second's.
    renderTextLayer(PAPER.slice(0, -1))
    renderTextLayer([
      {
        runs: "图 2. Mask R-CNN 在 COCO 测试集上的结果。这些结果基于 ResNet-101，掩码 AP 为 35.7，",
        x: 50,
        y: 1000,
        size: 8,
      },
      { runs: "运行速度为每秒 5 帧。掩码以彩色显示。", x: 50, y: 1010, size: 8 },
      { runs: "我们的方法在所有指标上均优于此前最佳的单", x: 50, y: 1030 },
      { runs: "模型结果，包括二零一六年挑战赛的冠军，而", x: 50, y: 1042 },
      { runs: "且没有使用任何额外的技巧。", x: 50, y: 1054 },
      { runs: "我们还给出了速度与精度之间的权衡，并在附", x: 200, y: 1030 },
      { runs: "录中列出了更多的消融实验结果与分析，以供", x: 200, y: 1042 },
      { runs: "后续的研究参考和比较。", x: 200, y: 1054 },
    ])

    expect(read("image classification.", "模型结果")?.text).toBe(
      "image classification.\n\n图 2. Mask R-CNN 在 COCO 测试集上的结果。这些结果基于 ResNet-101，掩码 AP 为 35.7，运行速度为每秒 5 帧。掩码以彩色显示。\n\n我们的方法在所有指标上均优于此前最佳的单模型结果",
    )
  })

  it("leaves out a figure's small labels at the head of the next page, though they outnumber its text", () => {
    // The labels have more characters than the page's text, so the size the
    // text is set in comes from the paragraphs of more than one line.
    renderTextLayer(PAPER.slice(0, -1))
    renderTextLayer([
      ...Array.from({ length: 12 }, (_, index) => ({
        runs: "person 1.00",
        x: 50 + (index % 3) * 90,
        y: 1000 + Math.floor(index / 3) * 20,
        size: 6,
      })),
      ...NEXT_PAGE.map((line) => ({ ...line, y: line.y + 100 })),
    ])

    expect(read("image classification.", "greatly benefited")?.text).toBe(
      "image classification.\n\ngreatly benefited",
    )
  })

  it("keeps a table that a selection within a column runs through, though its cells step back up", () => {
    // A table drawn column by column: its first column of cells from top to
    // bottom, then its second, back at the top. Then an equation set in the
    // middle of the column.
    const methods = ["Method", "Plain-18", "Plain-34", "ResNet-18", "ResNet-34", "ResNet-50"]
    const errors = ["Error", "27.94", "28.54", "27.88", "25.03", "22.85"]
    renderTextLayer([
      { runs: "Results", x: 50, y: 0, size: 12 },
      { runs: "as the table below shows.", x: 50, y: 20 },
      ...methods.map((runs, row) => ({ runs, x: 50, y: 40 + row * 10, size: 8 })),
      ...errors.map((runs, row) => ({ runs, x: 150, y: 40 + row * 10, size: 8 })),
      { runs: "y = F(x) + x", x: 120, y: 110 },
      { runs: "The results are clear.", x: 50, y: 130 },
    ])
    const table = `${methods.join(" ")}\n\n${errors.join(" ")}`

    expect(read("as the table", "The results")?.text).toBe(
      `as the table below shows.\n\n${table}\n\ny = F(x) + x\n\nThe results`,
    )
    // A selection that ends right of where it started, but lower down, is in
    // one column too.
    expect(read("Results", "F(x)")?.text).toBe(
      `Results\n\nas the table below shows.\n\n${table}\n\ny = F(x)`,
    )
  })

  it("keeps every line of a selection that goes back up its own column", () => {
    // A page that draws its running head last, after its footnote.
    renderTextLayer([
      { runs: "The last line of the page's text.", x: 50, y: 100 },
      { runs: "1 A footnote in smaller type.", x: 50, y: 300, size: 8 },
      { runs: "Journal of Things", x: 50, y: 0 },
    ])

    expect(read("page's text.", "Journal")?.text).toBe(
      "page's text.\n\n1 A footnote in smaller type.\n\nJournal",
    )
  })

  it("keeps a heading that a selection within a column runs through", () => {
    renderTextLayer([
      { runs: "That ends the first section.", x: 50, y: 0 },
      { runs: "2. Related Work", x: 50, y: 20, size: 12 },
      { runs: "Prior studies have shown it.", x: 50, y: 40 },
    ])

    expect(read("first section.", "Prior")).toEqual({
      text: "first section.\n\n2. Related Work\n\nPrior",
      paragraphs: [
        "That ends the first section.",
        "2. Related Work",
        "Prior studies have shown it.",
      ],
    })
  })

  it("reads a selection from one page into the next", () => {
    // arXiv draws its stamp after the rest of a paper's first page.
    renderTextLayer([...PAPER, ARXIV_STAMP])
    renderTextLayer(NEXT_PAGE)

    expect(read("image classification.", "greatly benefited")).toEqual({
      text: "image classification.\n\ngreatly benefited",
      paragraphs: [INTRODUCTION, NEXT_COLUMN_PARAGRAPH],
    })
  })

  it("passes over a page in between whose text pdf.js hasn't laid out yet", () => {
    renderTextLayer(PAPER)
    renderTextLayer([])
    renderTextLayer(NEXT_PAGE)

    expect(read("image classification.", "greatly benefited")?.paragraphs).toEqual([
      INTRODUCTION,
      NEXT_COLUMN_PARAGRAPH,
    ])
  })

  it("leaves out the hyphen of a broken word that a selection starts or ends on", () => {
    renderTextLayer(PAPER)
    const ending = read("as learn-")
    const starting = read("-", "ing residual")

    expect(ending?.text).toBe("as learn")
    expect(starting?.text).toBe("ing residual")
    for (const reading of [ending, starting]) {
      expect(toSelectionPromptContext(reading?.paragraphs, reading?.text ?? "")).toBeDefined()
    }
  })

  it("keeps a hyphen that doesn't break a word", () => {
    renderTextLayer([
      { runs: "a well-known result of the state-", x: 50, y: 0 },
      { runs: "Of-The-Art method", x: 50, y: 12 },
    ])

    expect(read("well-known", "Of-The")?.text).toBe("well-known result of the state- Of-The")
  })

  it("keeps the hyphen of a compound or a web address broken at the end of a line", () => {
    renderTextLayer([
      { runs: "It beats the state-of-", x: 50, y: 0 },
      { runs: "the-art and a state-of-the-", x: 50, y: 12 },
      { runs: "art model, as https://example.com/very-", x: 50, y: 24 },
      { runs: "long shows, and learn-", x: 50, y: 36 },
      { runs: "ing goes on.", x: 50, y: 48 },
    ])
    const address = read("very-", "long")

    expect(read("It", "goes on.")?.text).toBe(
      "It beats the state-of-the-art and a state-of-the-art model, as https://example.com/very-long shows, and learning goes on.",
    )
    // Only the line's last word holds the slash that keeps its hyphen.
    expect(address?.text).toBe("very-long")
    expect(toSelectionPromptContext(address?.paragraphs, address?.text ?? "")).toBeDefined()
  })

  it("mends a word broken before a part spelled like to or nor", () => {
    renderTextLayer([
      { runs: "Presentamos este proyec-", x: 50, y: 0 },
      { runs: "to de investigación, from low-", x: 50, y: 12 },
      { runs: "to high-resolution, with mi-", x: 50, y: 24 },
      { runs: "nor changes.", x: 50, y: 36 },
    ])

    expect(read("Presentamos", "changes.")?.text).toBe(
      "Presentamos este proyecto de investigación, from low- to high-resolution, with minor changes.",
    )
  })

  it("keeps a hyphen after a part that a line break doesn't leave of a word", () => {
    renderTextLayer([
      { runs: "We cluster the features with k-", x: 50, y: 0 },
      { runs: "means and train a CNN-", x: 50, y: 12 },
      { runs: "based detector on 3D-", x: 50, y: 24 },
      { runs: "aware views of an α-", x: 50, y: 36 },
      { runs: "helix and a Т-", x: 50, y: 48 },
      { runs: "образный joint. A Trans-", x: 50, y: 60 },
      { runs: "former reaches the same error, η α-", x: 50, y: 72 },
      { runs: "λήθεια.", x: 50, y: 84 },
    ])

    // Greek hyphenation may leave one letter before a break, so a Greek
    // letter before more Greek is mended.
    expect(read("We cluster", "λήθεια.")?.text).toBe(
      "We cluster the features with k-means and train a CNN-based detector on 3D-aware views of an α-helix and a Т-образный joint. A Transformer reaches the same error, η αλήθεια.",
    )
  })

  it("keeps the hyphen of a word the page spells with it elsewhere", () => {
    renderTextLayer([
      { runs: "Its self-attention layer helps, and a second self-", x: 50, y: 0 },
      { runs: "attention’s weights help again, as a real-", x: 50, y: 12 },
      { runs: "time system shows.", x: 50, y: 24 },
    ])

    // A compound of plain words the page doesn't show whole can't be told
    // from a word broken at a line end.
    expect(read("Its", "shows.")?.text).toBe(
      "Its self-attention layer helps, and a second self-attention’s weights help again, as a realtime system shows.",
    )
  })

  it("keeps the hyphen of a term written against Chinese with no space", () => {
    // A Chinese character ends a word as a space does, so the rules for a
    // hyphen at a line end see x and self, not 并沿x or 层后加入self.
    renderTextLayer([
      { runs: "我们用k-", x: 50, y: 0 },
      { runs: "means聚类，并沿x-", x: 50, y: 12 },
      { runs: "axis方向平移。", x: 50, y: 24 },
      { runs: "我们的模型使用self-attention机制。", x: 50, y: 50 },
      { runs: "之后我们在每一层后加入self-", x: 50, y: 62 },
      { runs: "attention层。", x: 50, y: 74 },
    ])

    expect(read("我们用", "attention层。")?.text).toBe(
      "我们用k-means聚类，并沿x-axis方向平移。\n\n我们的模型使用self-attention机制。之后我们在每一层后加入self-attention层。",
    )
  })

  it("keeps a hyphen left hanging for a later word at the end of a line", () => {
    renderTextLayer([
      { runs: "It plans for the short-", x: 50, y: 0 },
      { runs: "and long-term, for Ein-", x: 50, y: 12 },
      { runs: "bzw. Ausgang, and learn-", x: 50, y: 24 },
      { runs: "ing goes on. La atención pre-", x: 50, y: 36 },
      { runs: "y postoperatoria es importan-", x: 50, y: 48 },
      { runs: "te, como двух-", x: 50, y: 60 },
      { runs: "и трёхэтажные дома.", x: 50, y: 72 },
    ])

    expect(read("It", "дома.")?.text).toBe(
      "It plans for the short- and long-term, for Ein- bzw. Ausgang, and learning goes on. La atención pre- y postoperatoria es importante, como двух- и трёхэтажные дома.",
    )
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

  it("passes over text turned round that a selection doesn't take in", () => {
    renderTextLayer([...PAPER.slice(0, 3), ARXIV_STAMP, ...PAPER.slice(3)])

    expect(read("reformulate")).toEqual({ text: "reformulate", paragraphs: [ABSTRACT] })
  })

  it("reads a page whose text layer is only moved or scaled", () => {
    const layer = renderTextLayer(PAPER)
    mockLayerTransform(layer, "matrix(1.5, 0, 0, 1.5, 10, 20)")

    expect(read("reformulate")).toEqual({ text: "reformulate", paragraphs: [ABSTRACT] })
  })

  it("asks the range about a few runs only, however many the page has", () => {
    // pdf.js puts the runs of a page that isn't tagged under one parent, and a
    // browser finds where a run is for a range by counting the runs before it.
    // These 1,000 runs are under one parent.
    const lines = Array.from({ length: 500 }, (_, row) => ({
      runs: [`Line ${row} starts `, "and ends."],
      x: 50,
      y: row * 12,
    }))
    renderTextLayer(lines)
    const intersectsNode = vi.spyOn(Range.prototype, "intersectsNode")
    const comparePoint = vi.spyOn(Range.prototype, "comparePoint")

    expect(read("Line 250", "Line 251")?.text).toBe("Line 250 starts and ends. Line 251")
    expect(intersectsNode.mock.calls.length + comparePoint.mock.calls.length).toBeLessThan(100)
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

    // The transforms Chrome computes for pdf.js's rotated text layers.
    it.each([
      ["a quarter", "matrix(0, 1, -1, 0, 1056, 0)"],
      ["half", "matrix(-1, 0, 0, -1, 816, 1056)"],
      ["three quarters of the", "matrix(0, -1, 1, 0, 0, 816)"],
    ])("a page shown turned %s way round", (_, matrix) => {
      const layer = renderTextLayer(PAPER)
      mockLayerTransform(layer, matrix)

      expect(read("reformulate")).toBeNull()
    })

    it("a selection within a column that takes in text turned round", () => {
      renderTextLayer([...PAPER, ARXIV_STAMP])
      // Vertical Japanese as LuaTeX-ja sets it: each character upright and a
      // run of its own, a number turned a quarter round, and the next column
      // on the left.
      const columns = [
        ["今", "日", "は", "12", "月", "の"],
        ["話", "で", "す", "。"],
      ]
      renderTextLayer(
        columns.flatMap((column, at) =>
          column.map((runs, index) => ({
            runs,
            x: 900 - at * 15,
            y: 400 + index * 10,
            ...(runs === "12" ? { rotate: "90deg" } : {}),
          })),
        ),
      )

      expect(read("arXiv")).toBeNull()
      expect(read("今", "す")).toBeNull()
    })

    it("a drag into the next page that ends in text turned round", () => {
      renderTextLayer(PAPER)
      renderTextLayer([
        ...NEXT_PAGE,
        { runs: "Table 1: Every method", x: 300, y: 1100, rotate: "-90deg" },
      ])

      expect(read("image classification.", "Every method")).toBeNull()
    })

    it("a drag across a page set sideways", () => {
      renderTextLayer(PAPER)
      // A landscape page: all its text turned a quarter turn.
      renderTextLayer([
        { runs: "Table 2: Every method we tried", x: 100, y: 500, rotate: "-90deg" },
        { runs: "Baseline network 71.2 28.8", x: 130, y: 500, rotate: "-90deg" },
      ])
      renderTextLayer(NEXT_PAGE)

      expect(read("image classification.", "greatly benefited")).toBeNull()
    })

    it("a click, at once", () => {
      renderTextLayer(PAPER)
      const { node, offset } = findText("reformulate")
      const intersectsNode = vi.spyOn(Range.prototype, "intersectsNode")
      const click = {
        startContainer: node,
        startOffset: offset,
        endContainer: node,
        endOffset: offset,
      }

      expect(readPdfTextLayerSelection([click])).toBeNull()
      expect(intersectsNode).not.toHaveBeenCalled()
    })

    it("a selection that takes in a slanted line", () => {
      // A scan whose text recognition found one line a little skewed.
      renderTextLayer([
        { runs: "The first line of a scanned page,", x: 50, y: 0 },
        { runs: "the second a little skewed,", x: 50, y: 12, rotate: "0.4deg" },
        { runs: "and the third level again.", x: 50, y: 24 },
      ])

      expect(read("first line", "third")).toBeNull()
    })

    it("a selection that takes in text written right to left", () => {
      renderTextLayer([{ runs: ["שלום", " ", "עולם"], x: 50, y: 0, dir: "rtl" }])

      expect(read("שלום", "עולם")).toBeNull()
    })

    it("a selection of several ranges", () => {
      renderTextLayer(PAPER)

      expect(
        readPdfTextLayerSelection([rangeBetween("Deeper"), rangeBetween("reformulate")]),
      ).toBeNull()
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
