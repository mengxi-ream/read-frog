import { SELECTION_CONTEXT_CHAR_LIMIT } from "@/utils/prompts/selection-context"

/**
 * A selection in a pdf.js text layer, read by where its text is on the page.
 *
 * pdf.js draws a PDF page as a picture and lays a transparent text layer over
 * it so the text can be selected: one absolutely positioned element per run of
 * text, in the order the PDF draws them. Nothing in it marks a line or a
 * paragraph, and the DOM reading in ./utils takes each run for a paragraph of
 * its own, so a word's context would be a line or less. Here lines are rebuilt
 * from the runs, and paragraphs from the lines, by where they are on screen:
 *
 * - A run continues a line when it shares at least half its height with the
 *   line and starts a little right of it. A jump of three line heights or more
 *   is another column or table cell.
 * - A line continues a paragraph when its text is about the size of the line
 *   above, it sits right under that line with no more than ordinary line
 *   spacing, it overlaps the paragraph from side to side (the same column), and
 *   it doesn't start indented.
 *
 * Lines join back into running text the way they were written: a word broken
 * at a hyphen is mended, CJK lines join with nothing between them, and other
 * lines with a space.
 */

/** Where a selection starts and ends, as ./utils keeps it. */
interface RangeBoundaries {
  startContainer: Node
  startOffset: number
  endContainer: Node
  endOffset: number
}

export interface PdfTextLayerSelection {
  /** The selected text, its lines joined back into running text. */
  text: string
  /**
   * The paragraphs the selection touches, joined the same way, so the text is
   * always in them. Cut to the lines around the selection when they would run
   * past what a prompt takes.
   */
  paragraphs: string[]
}

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

interface Run {
  element: Element
  /** Null for a run of whitespace, which only spaces out the line it is in. */
  box: Box | null
}

interface Line extends Box {
  runs: Run[]
  height: number
  /** The height most of its characters have, so a superscript doesn't change it. */
  size: number
}

interface Paragraph {
  lines: Line[]
  left: number
  right: number
}

interface SelectedLine {
  paragraph: Paragraph
  line: Line
  /** Where the line is in its paragraph. */
  index: number
  text: string
  reachesLineEnd: boolean
}

interface SelectedParagraph {
  paragraph: Paragraph
  lines: SelectedLine[]
}

const TEXT_LAYER_SELECTOR = ".textLayer"
// pdf.js wraps the runs of a tagged part of the page in one of these.
const MARKED_CONTENT_CLASS = "markedContent"

// The rules' limits, in line heights.
const LINE_MIN_SHARED_HEIGHT = 0.5
const LINE_MAX_STEP_BACK = 1
const LINE_MAX_GAP = 3
const SIZE_TOLERANCE = 0.12
const PARAGRAPH_MAX_OVERLAP = 0.3
const PARAGRAPH_MAX_GAP = 0.8
const PARAGRAPH_MAX_INDENT = 0.8

const PARAGRAPH_SEPARATOR = "\n\n"
const WHITESPACE_REGEX = /\s+/g
const CONTROL_CHARACTER_REGEX = /\p{Cc}/gu
const ZERO_WIDTH_SPACE_REGEX = /​/g
// What pdf.js's normalizeUnicode() folds (ligatures such as ﬁ, presentation
// forms, odd spaces), plus the Kangxi radicals some CJK fonts map their glyphs
// to: ⽤ looks like 用 but is another character, so a search or a saved note
// wouldn't match it.
const COMPATIBILITY_CHARACTERS_REGEX =
  /[ µ;ຳ -  Ω⼀-⿕ﬀ-ﬆﬠ-זּטּ-לּמּנּסּףּפּצּ-ﮡﮤ-ﮩﮮ-ﮱﯓ-ﯜﯞ-ﯧﯪ-ﯸﯼﯽﰀ-ﱝﱤ-ﳱﳵ-ﴽﶈﷴﷺﷻﹱﹷﹹﹻﹽ]+/gu
const ENDS_WITH_WORD_HYPHEN_REGEX = /\p{L}[-­‐]$/u
const STARTS_LOWERCASE_REGEX = /^\p{Ll}/u
// Chinese and Japanese put no spaces between words, so a line break in them
// stands for nothing. Korean puts spaces between words and isn't here.
const ENDS_UNSPACED_REGEX = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}　-〿＀-￯]$/u
const STARTS_UNSPACED_REGEX = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}　-〿＀-￯]/u

/**
 * The selection read from the pdf.js text layers it is in. Null when it isn't
 * all in readable text layers: one end is outside them, the page is shown
 * turned, or the layer isn't laid out the way pdf.js lays it out.
 */
export function readPdfTextLayerSelection(
  ranges: readonly RangeBoundaries[],
): PdfTextLayerSelection | null {
  const selected: SelectedLine[] = []
  for (const boundaries of ranges) {
    const lines = readSelectedLines(boundaries)
    if (!lines) {
      return null
    }
    selected.push(...lines)
  }

  const first = selected[0]
  const last = selected.at(-1)
  if (!first || !last) {
    return null
  }

  // A drag from one column into the next also sweeps up what the PDF draws in
  // between, such as footnotes and the labels in a figure. Lines whose size is
  // neither end's are left out.
  const kept = selected.filter(
    ({ line }) =>
      isSimilarSize(line.size, first.line.size) || isSimilarSize(line.size, last.line.size),
  )
  const groups = groupByParagraph(kept)
  const text = groups.map(joinSelectedParagraph).join(PARAGRAPH_SEPARATOR)
  return text === "" ? null : { text, paragraphs: fitParagraphs(groups) }
}

function findTextLayer(node: Node) {
  const element = node instanceof Element ? node : node.parentElement
  return element?.closest(TEXT_LAYER_SELECTOR) ?? null
}

function readSelectedLines(boundaries: RangeBoundaries): SelectedLine[] | null {
  const { startContainer, startOffset, endContainer, endOffset } = boundaries
  const startLayer = findTextLayer(startContainer)
  const endLayer = findTextLayer(endContainer)
  if (
    !startLayer ||
    !endLayer ||
    !startContainer.isConnected ||
    startContainer.getRootNode() !== endContainer.getRootNode()
  ) {
    return null
  }

  const range = (startContainer.ownerDocument ?? document).createRange()
  try {
    range.setStart(startContainer, startOffset)
    range.setEnd(endContainer, endOffset)
  } catch {
    return null
  }

  const layers = startLayer === endLayer ? [startLayer] : findLayersIn(range)
  const selected: SelectedLine[] = []
  for (const layer of layers) {
    const runs = readRuns(layer)
    // A page pdf.js hasn't laid its text out on yet has nothing to read.
    if (!runs.some(({ box }) => box)) {
      continue
    }
    if (!isReadableTextLayer(layer, runs)) {
      return null
    }

    for (const paragraph of groupParagraphs(groupLines(runs))) {
      paragraph.lines.forEach((line, index) => {
        const text = line.runs.map(({ element }) => readSelectedText(element, range)).join("")
        if (text.trim() !== "") {
          selected.push({
            paragraph,
            line,
            index,
            text,
            reachesLineEnd: reachesLineEnd(line, range),
          })
        }
      })
    }
  }
  return selected
}

// A selection from one page into another: every text layer it crosses.
function findLayersIn(range: Range) {
  const ancestor = range.commonAncestorContainer
  const scope =
    ancestor instanceof Element ||
    ancestor instanceof Document ||
    ancestor instanceof DocumentFragment
      ? ancestor
      : ancestor.parentElement
  return scope
    ? [...scope.querySelectorAll(TEXT_LAYER_SELECTOR)].filter((layer) =>
        range.intersectsNode(layer),
      )
    : []
}

// pdf.js lays each run out absolutely, in the layer or in a marked-content
// wrapper. A line break after a run is a <br>.
function collectRunElements(container: Element, elements: Element[] = []) {
  for (const child of container.children) {
    if (child.classList.contains(MARKED_CONTENT_CLASS)) {
      collectRunElements(child, elements)
    } else if (child.localName !== "br") {
      elements.push(child)
    }
  }
  return elements
}

function readRuns(layer: Element): Run[] {
  const runs: Run[] = []
  for (const element of collectRunElements(layer)) {
    const text = element.textContent ?? ""
    if (text === "") {
      continue
    }
    if (text.trim() === "") {
      runs.push({ element, box: null })
      continue
    }
    if (isTurnedRun(element)) {
      continue
    }

    const { left, right, top, bottom } = element.getBoundingClientRect()
    if (right > left && bottom > top) {
      runs.push({ element, box: { left, right, top, bottom } })
    }
  }
  return runs
}

// pdf.js turns a run drawn at an angle (a note in the margin, a label in a
// figure, a line of vertical CJK) with a --rotate property. Versions before 4
// put the rotation in the transform.
function isTurnedRun(element: Element) {
  if (!(element instanceof HTMLElement)) {
    return false
  }
  const rotate = Number.parseFloat(element.style.getPropertyValue("--rotate"))
  return (
    (Number.isFinite(rotate) && rotate % 360 !== 0) || element.style.transform.includes("rotate")
  )
}

// A page shown turned, which pdf.js does with a rotate() on the whole layer.
// Browsers give a computed transform as none or a matrix.
function isTurnedTransform(transform: string) {
  if (transform === "" || transform === "none") {
    return false
  }
  const matrix = /^matrix\(([^)]*)\)$/.exec(transform)
  if (!matrix?.[1]) {
    return true
  }
  const [, b = 0, c = 0] = matrix[1].split(",").map(Number)
  return Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6
}

// The rules work on runs laid out where the PDF draws them, on a page that
// isn't turned. A layer laid out any other way is left to the DOM reading.
function isReadableTextLayer(layer: Element, runs: readonly Run[]) {
  const run = runs.find(({ box }) => box)
  const view = layer.ownerDocument.defaultView
  if (!run || !view) {
    return false
  }
  return (
    view.getComputedStyle(run.element).position === "absolute" &&
    !isTurnedTransform(view.getComputedStyle(layer).transform)
  )
}

function boxHeight(box: Box) {
  return box.bottom - box.top
}

function continuesLine(line: Line, box: Box) {
  const smaller = Math.min(line.height, boxHeight(box))
  const shared = Math.min(line.bottom, box.bottom) - Math.max(line.top, box.top)
  const gap = box.left - line.right
  return (
    shared >= LINE_MIN_SHARED_HEIGHT * smaller &&
    gap > -LINE_MAX_STEP_BACK * smaller &&
    gap < LINE_MAX_GAP * Math.max(line.height, boxHeight(box))
  )
}

function groupLines(runs: readonly Run[]): Line[] {
  const lines: Line[] = []
  let line: Line | null = null
  for (const run of runs) {
    const { box } = run
    if (!box) {
      line?.runs.push(run)
      continue
    }

    if (line && continuesLine(line, box)) {
      line.runs.push(run)
      line.left = Math.min(line.left, box.left)
      line.right = Math.max(line.right, box.right)
      line.top = Math.min(line.top, box.top)
      line.bottom = Math.max(line.bottom, box.bottom)
      line.height = Math.max(line.height, boxHeight(box))
      continue
    }

    line = { runs: [run], ...box, height: boxHeight(box), size: boxHeight(box) }
    lines.push(line)
  }

  for (const each of lines) {
    each.size = readMainSize(each)
  }
  return lines
}

// The height that the most characters in the line have.
function readMainSize(line: Line) {
  const lengthBySize = new Map<number, number>()
  for (const { element, box } of line.runs) {
    if (box) {
      const size = Math.round(boxHeight(box) * 2) / 2
      lengthBySize.set(size, (lengthBySize.get(size) ?? 0) + (element.textContent?.length ?? 0))
    }
  }

  let mainSize = line.height
  let mostCharacters = -1
  for (const [size, length] of lengthBySize) {
    if (length > mostCharacters) {
      mainSize = size
      mostCharacters = length
    }
  }
  return mainSize
}

function isSimilarSize(a: number, b: number) {
  return Math.abs(a - b) <= SIZE_TOLERANCE * Math.max(a, b)
}

function continuesParagraph(paragraph: Paragraph, line: Line) {
  const previous = paragraph.lines.at(-1)
  if (!previous || !isSimilarSize(line.size, previous.size)) {
    return false
  }

  const gap = line.top - previous.bottom
  return (
    gap >= -PARAGRAPH_MAX_OVERLAP * previous.size &&
    gap <= PARAGRAPH_MAX_GAP * previous.size &&
    line.right > paragraph.left &&
    line.left < paragraph.right &&
    line.left <= paragraph.left + PARAGRAPH_MAX_INDENT * previous.size
  )
}

function groupParagraphs(lines: readonly Line[]): Paragraph[] {
  const paragraphs: Paragraph[] = []
  let paragraph: Paragraph | null = null
  for (const line of lines) {
    if (paragraph && continuesParagraph(paragraph, line)) {
      paragraph.lines.push(line)
      paragraph.left = Math.min(paragraph.left, line.left)
      paragraph.right = Math.max(paragraph.right, line.right)
      continue
    }

    paragraph = { lines: [line], left: line.left, right: line.right }
    paragraphs.push(paragraph)
  }
  return paragraphs
}

function readTextNodes(element: Element) {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node as Text)
  }
  return nodes
}

// The part of a run's text that the range covers.
function readSelectedText(element: Element, range: Range) {
  if (!range.intersectsNode(element)) {
    return ""
  }

  let text = ""
  for (const node of readTextNodes(element)) {
    // comparePoint: below 0 before the range, above 0 after it.
    if (range.comparePoint(node, node.length) < 0 || range.comparePoint(node, 0) > 0) {
      continue
    }
    const start = node === range.startContainer ? range.startOffset : 0
    const end = node === range.endContainer ? range.endOffset : node.length
    text += node.data.slice(start, end)
  }
  return text
}

function reachesLineEnd(line: Line, range: Range) {
  const lastRun = line.runs.findLast(({ box }) => box)
  const lastText = lastRun ? readTextNodes(lastRun.element).at(-1) : undefined
  return lastText !== undefined && range.comparePoint(lastText, lastText.length) === 0
}

function readLineText(line: Line) {
  return line.runs.map(({ element }) => element.textContent ?? "").join("")
}

function cleanText(text: string) {
  return text
    .replace(ZERO_WIDTH_SPACE_REGEX, "")
    .replace(CONTROL_CHARACTER_REGEX, " ")
    .replace(WHITESPACE_REGEX, " ")
    .trim()
}

// A word broken at the end of a line, such as learn- before ing.
function breaksWord(line: string, nextLine: string) {
  return ENDS_WITH_WORD_HYPHEN_REGEX.test(line) && STARTS_LOWERCASE_REGEX.test(nextLine)
}

function joinLines(lines: readonly string[]) {
  let joined = ""
  for (const line of lines.map(cleanText)) {
    if (line === "") {
      continue
    }
    if (joined === "") {
      joined = line
    } else if (breaksWord(joined, line)) {
      joined = joined.slice(0, -1) + line
    } else if (ENDS_UNSPACED_REGEX.test(joined) || STARTS_UNSPACED_REGEX.test(line)) {
      joined += line
    } else {
      joined += ` ${line}`
    }
  }
  return joined.replace(COMPATIBILITY_CHARACTERS_REGEX, (characters) =>
    characters.normalize("NFKC"),
  )
}

function groupByParagraph(lines: readonly SelectedLine[]) {
  const groups: SelectedParagraph[] = []
  for (const line of lines) {
    const group = groups.at(-1)
    if (group?.paragraph === line.paragraph) {
      group.lines.push(line)
    } else {
      groups.push({ paragraph: line.paragraph, lines: [line] })
    }
  }
  return groups
}

function joinSelectedParagraph({ paragraph, lines }: SelectedParagraph) {
  const texts = lines.map(({ text }) => cleanText(text))
  const last = lines.at(-1)
  const nextLine = last ? paragraph.lines[last.index + 1] : undefined
  // The paragraph mends a word broken at the end of a line. A selection that
  // ends on that line's hyphen leaves it out as well, or the paragraph wouldn't
  // hold the selection.
  if (last?.reachesLineEnd && nextLine) {
    const lastText = texts.at(-1) ?? ""
    if (breaksWord(lastText, cleanText(readLineText(nextLine)))) {
      texts[texts.length - 1] = lastText.slice(0, -1)
    }
  }
  return joinLines(texts)
}

function fitsPrompt(paragraphs: readonly string[]) {
  return paragraphs.join(PARAGRAPH_SEPARATOR).length <= SELECTION_CONTEXT_CHAR_LIMIT
}

// A prompt keeps a passage's first SELECTION_CONTEXT_CHAR_LIMIT characters and
// leaves the passage out when the selection is past them. So paragraphs too
// long for that are cut to the selected lines and as many lines next to them
// as fit, as a list of references with no space between its entries is.
function fitParagraphs(groups: readonly SelectedParagraph[]) {
  const lines = groups.flatMap((group) =>
    group.paragraph.lines.map((line, index) => ({ group, line, index })),
  )
  const join = (from: number, to: number) =>
    groups
      .map((group) =>
        joinLines(
          lines
            .slice(from, to + 1)
            .filter((entry) => entry.group === group)
            .map((entry) => readLineText(entry.line)),
        ),
      )
      .filter((paragraph) => paragraph !== "")

  const whole = join(0, lines.length - 1)
  const firstGroup = groups[0]
  const lastGroup = groups.at(-1)
  if (fitsPrompt(whole) || !firstGroup || !lastGroup) {
    return whole
  }

  let from = lines.findIndex(
    (entry) => entry.group === firstGroup && entry.index === firstGroup.lines[0]?.index,
  )
  let to = lines.findLastIndex(
    (entry) => entry.group === lastGroup && entry.index === lastGroup.lines.at(-1)?.index,
  )
  let paragraphs = join(from, to)
  for (let grew = true; grew;) {
    grew = false
    if (from > 0 && fitsPrompt(join(from - 1, to))) {
      from -= 1
      grew = true
    }
    if (to < lines.length - 1 && fitsPrompt(join(from, to + 1))) {
      to += 1
      grew = true
    }
    if (grew) {
      paragraphs = join(from, to)
    }
  }
  return paragraphs
}
