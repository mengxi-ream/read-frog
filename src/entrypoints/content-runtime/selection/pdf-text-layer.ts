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
 * at a hyphen is mended, and a hyphen that a line break can't have put there
 * stays. That is the hyphen of a word with another hyphen (state-of-the-art)
 * or of a web address, one after a single letter, a capital inside a word or a
 * digit (k-means, α-helix, CNN-based, 3D-aware), one in a word the page spells
 * with it elsewhere (self-attention), and one left hanging for a later word
 * (short- and long-term). A compound of plain words broken at its only
 * hyphen, which the page doesn't show whole, can't be told from a broken word
 * without a dictionary, and is mended. CJK lines join with nothing between
 * them, and other lines join with a space.
 *
 * The rules read text that runs left to right on an upright page. A selection
 * that takes in any other text is left to the DOM reading, except text turned
 * round that a drag into the next column or page sweeps up on the way, such as
 * a stamp in the margin, which is left out. Turned text the selection starts or
 * ends in, or a page whose text is mostly turned, such as a table set sideways,
 * is what is read, so such a selection is left to the DOM reading too.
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
  /** The height most of its characters have, as for a line. */
  size: number
}

/**
 * Which way a run's text goes: across the page from left to right, turned a
 * quarter, half or three-quarter turn round, or any other way.
 */
type RunDirection = "across" | "turned" | "other"

interface SelectedText {
  lines: SelectedLine[]
  /** Whether the selection takes in text turned round, which isn't in the lines. */
  takesInTurned: boolean
}

interface SelectedLine {
  /** The text layer of the page the line is on. */
  layer: Element
  paragraph: Paragraph
  line: Line
  /** Where the line is in its paragraph. */
  index: number
  text: string
  reachesLineEnd: boolean
  /**
   * The size the text of the line's page is set in: that of most of its
   * paragraphs of more than one line, so a figure's many small labels don't
   * count, or, on a page with none, that of most of its text.
   */
  textSize: number
  /** The paragraphs of more than one line on the line's page in about that size. */
  textParagraphs: readonly Paragraph[]
  /**
   * The words with a hyphen inside a line on the line's page, in lower case,
   * cut into pairs of the parts on either side of each hyphen.
   */
  hyphenatedWords: ReadonlySet<string>
}

/**
 * How a line runs on into the next line: with its hyphen dropped and nothing
 * between them, with nothing between them, or with a space.
 */
type LineJoin = "mend" | "close" | "space"

interface LineText {
  /** A line's text, or the part of it a selection covers. */
  text: string
  /** How the whole line runs on into the next line of its paragraph. */
  join?: LineJoin
}

interface SelectedParagraph {
  paragraph: Paragraph
  lines: SelectedLine[]
  /** The text of each line in the paragraph. */
  lineTexts: LineText[]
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
// How far above its line, for the line's size, a footnote's number is raised.
const MARK_MIN_RAISE = 0.25
// How far right of the text's left edge, for the text's size, the first line
// of a paragraph can start, as it does when indented.
const FIRST_LINE_MAX_INDENT = 2
// How far, in degrees, a run can be drawn from level or from a right angle
// before it counts as slanted.
const MAX_SLANT = 0.01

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
const ROTATE_REGEX = /rotate\(([^)]*)deg\)/
const ENDS_WITH_WORD_HYPHEN_REGEX = /\p{L}[-­‐]$/u
const STARTS_LOWERCASE_REGEX = /^\p{Ll}/u
const HYPHEN_REGEX = /[-­‐]/u
// A slash or a dot inside a word: a web address or a path.
const ADDRESS_REGEX = /\/|[^.]\.[^.]/u
const TRAILING_PUNCTUATION_REGEX = /\p{P}+$/u
// The letters and digits at the end of a word, after any hyphen or bracket,
// and at its start, before any apostrophe or punctuation.
const WORD_END_REGEX = /[\p{L}\p{N}]+$/u
const WORD_START_REGEX = /^[\p{L}\p{N}]+/u
const ONE_LETTER_REGEX = /^\p{L}$/u
const CAPITAL_INSIDE_OR_DIGIT_REGEX = /.\p{Lu}|\p{N}/u
const GREEK_REGEX = /^\p{Script=Greek}/u
// A word with a hyphen inside it, such as self-attention.
const HYPHENATED_WORD_REGEX = /[\p{L}\p{N}]+(?:[-‐][\p{L}\p{N}]+)+/gu
const INNER_HYPHEN_REGEX = /[-‐]/u
// The words a hyphen left hanging for a later word comes before, as in short-
// and long-term, Ein- und Ausgang or pre- y postoperatoria: and and or, and
// those of one letter in Spanish, Italian, Portuguese, Catalan and the Slavic
// languages. A word of one letter can't be what a line break leaves of
// another, as hyphenation in these languages leaves at least two letters
// after a break. Longer ones, such as Dutch en or Swedish och, also end words
// that a line break splits (Ide-en, ep-och), and aren't here. To and nor end
// such words too (proyec-to, mi-nor), so they count only before a word with a
// hyphen of its own, as in low- to high-resolution.
const SUSPENDED_HYPHEN_FOLLOWERS = new Set([
  ...["and", "or", "und", "oder", "bzw", "sowie", "et", "ou"],
  ...["y", "e", "o", "u", "i", "a", "и", "і", "й"],
])
const SUSPENDED_HYPHEN_FOLLOWERS_BEFORE_COMPOUND = new Set(["to", "nor"])
// Chinese and Japanese put no spaces between words, so a line break in them
// stands for nothing. Korean puts spaces between words and isn't here.
const ENDS_UNSPACED_REGEX = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}　-〿＀-￯]$/u
const STARTS_UNSPACED_REGEX = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}　-〿＀-￯]/u
// Nor do they put spaces around a word of another script, such as x-axis in
// 沿x-axis方向, which ends at them as at a space.
const UNSPACED_REGEX = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}　-〿＀-￯]/gu

/**
 * The selection read from the pdf.js text layers it is in. Null when it isn't
 * all in readable text layers: one end is outside them, it takes in text the
 * rules can't read, the page is shown turned, or the layer isn't laid out the
 * way pdf.js lays it out. Also null for a selection of several ranges, which
 * only Firefox makes (a Ctrl+drag, or a drag across a figure pdf.js keeps
 * from being selected), and at once for a click, which selects nothing.
 */
export function readPdfTextLayerSelection(
  ranges: readonly RangeBoundaries[],
): PdfTextLayerSelection | null {
  const [boundaries] = ranges
  const reading =
    boundaries && ranges.length === 1 && !isCollapsed(boundaries)
      ? readSelectedLines(boundaries)
      : null
  const first = reading?.lines[0]
  const last = reading?.lines.at(-1)
  if (!reading || !first || !last) {
    return null
  }

  // A drag from the foot of one column or page into the head of the next also
  // sweeps up what the PDF draws in between: footnotes, the labels in a
  // figure, a stamp in the margin. Such a drag ends on another page, or above
  // and right of the column it started in. Paragraphs in smaller type than
  // both ends and the text of their page are left out of it, unless they are
  // lined up with that text, as a paragraph a translation set smaller to fit
  // the box of the original is, or the selected text goes on above and below
  // them in their column, as it does for code or a formula. Text turned round
  // is left out too, while a heading, in larger type, stays.
  // Each paragraph is kept or left out whole, by the size most of its text is
  // set in, so the text read stays part of the paragraphs that go with it.
  // Any other selection keeps every line, a table or a figure in its column
  // too, and one that takes in text turned round is left to the DOM reading,
  // as that text may be part of what is read, such as a number in vertical
  // Japanese.
  const movesOn =
    first.layer !== last.layer ||
    (last.paragraph.left >= first.paragraph.right && last.line.top < first.line.top)
  if (reading.takesInTurned && !movesOn) {
    return null
  }
  const groups = groupByParagraph(reading.lines)
  const kept = movesOn ? keepMovedOnParagraphs(groups, first.paragraph, last.paragraph) : groups
  const text = kept.map(joinSelectedParagraph).join(PARAGRAPH_SEPARATOR)
  return text === "" ? null : { text, paragraphs: fitParagraphs(kept) }
}

// The paragraphs a drag that moves on keeps:
// - those not in smaller type than an end or than the text of their page: the
//   text, a heading, a caption;
// - those in smaller type lined up with the text, in their column or across
//   the page, as BabelDOC sets each translated paragraph, a caption too, as
//   small as it needs to fit the box of the original, even the indented
//   first line of one that goes on in the next column; but not a footnote,
//   which starts with its number raised;
// - those with lines of the selected text above and below them in their
//   column, such as code, a formula, or a figure between two captions.
// The selected text is the paragraphs kept by their size that run to more
// than one line or are lined up on the left with an end, so a page number
// centred under the footnotes doesn't keep those. So a figure's labels and a
// table's cells in smaller type, set apart from the text, are left out, and
// so is a caption in smaller type on one line, which ends short of the text's
// right edge.
function keepMovedOnParagraphs(
  groups: readonly SelectedParagraph[],
  first: Paragraph,
  last: Paragraph,
) {
  const isLarge = ({ paragraph, lines }: SelectedParagraph) =>
    [first.size, last.size, lines[0]?.textSize ?? 0].some(
      (size) => !isSmaller(paragraph.size, size),
    )
  const textLines = groups
    .filter(
      (group) =>
        isLarge(group) &&
        (group.paragraph.lines.length > 1 ||
          [first, last].some(
            (end) =>
              Math.abs(group.paragraph.left - end.left) <=
              PARAGRAPH_MAX_INDENT * group.paragraph.size,
          )),
    )
    .flatMap(({ lines }) => lines)
  return groups.filter(
    (group) =>
      isLarge(group) ||
      (isLinedUpWithText(group) && !startsWithMark(group.paragraph)) ||
      isAmidText(group, textLines),
  )
}

// Whether a paragraph's left edge is lined up with that of a paragraph of the
// text on its page, to within about a character or indented by up to about
// two, as a paragraph's first line can be; and its right edge with that of
// one too, which is the same one unless it is set across columns.
function isLinedUpWithText({ paragraph, lines }: SelectedParagraph) {
  const text = lines[0]?.textParagraphs ?? []
  return (
    text.some(
      ({ left, size }) =>
        paragraph.left >= left - size && paragraph.left <= left + FIRST_LINE_MAX_INDENT * size,
    ) && text.some(({ right, size }) => Math.abs(right - paragraph.right) <= size)
  )
}

// Whether a paragraph starts with a mark raised above its line, as a footnote
// starts with its number. The line's foot is that of its runs in its main
// size, so the denominator of a fraction, set lower, doesn't count.
function startsWithMark({ lines: [line] }: Paragraph) {
  const box = line?.runs.find((run) => run.box)?.box
  if (!line || !box) {
    return false
  }
  const foot = line.runs.reduce(
    (lowest, { box: each }) =>
      each && readSize(each) === line.size ? Math.max(lowest, each.bottom) : lowest,
    -Infinity,
  )
  return foot - box.bottom >= MARK_MIN_RAISE * line.size
}

// Whether lines of the selected text are above and below a paragraph in its
// column.
function isAmidText({ paragraph, lines }: SelectedParagraph, textLines: readonly SelectedLine[]) {
  const layer = lines[0]?.layer
  const top = paragraph.lines[0]?.top ?? 0
  const bottom = paragraph.lines.at(-1)?.bottom ?? 0
  const inColumn = textLines.filter(
    ({ layer: textLayer, line }) =>
      textLayer === layer && line.left < paragraph.right && line.right > paragraph.left,
  )
  return (
    inColumn.some(({ line }) => line.bottom <= top) &&
    inColumn.some(({ line }) => line.top >= bottom)
  )
}

function isCollapsed({ startContainer, startOffset, endContainer, endOffset }: RangeBoundaries) {
  return startContainer === endContainer && startOffset === endOffset
}

function findTextLayer(node: Node) {
  const element = node instanceof Element ? node : node.parentElement
  return element?.closest(TEXT_LAYER_SELECTOR) ?? null
}

function readSelectedLines(boundaries: RangeBoundaries): SelectedText | null {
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
  let takesInTurned = false
  // How the text the selection starts and ends in runs.
  let firstDirection: RunDirection | undefined
  let lastDirection: RunDirection | undefined
  for (const layer of layers) {
    const elements = collectRunElements(layer)
    const covered = readCoveredRuns(elements, range)
    let layerTakesInTurned = false
    for (const [element, text] of covered.texts) {
      if (text.trim() === "") {
        continue
      }
      const direction = readRunDirection(element)
      firstDirection ??= direction
      lastDirection = direction
      if (direction === "other") {
        return null
      }
      layerTakesInTurned ||= direction === "turned"
    }
    if (layerTakesInTurned) {
      if (isMostlyTurned(elements)) {
        return null
      }
      takesInTurned = true
    }

    const runs = readRuns(elements)
    // A page pdf.js hasn't laid its text out on yet has nothing to read.
    if (!runs.some(({ box }) => box)) {
      continue
    }
    if (!isReadableTextLayer(layer, runs)) {
      return null
    }

    const lines = groupLines(runs)
    const paragraphs = groupParagraphs(lines)
    const longParagraphs = paragraphs.filter((paragraph) => paragraph.lines.length > 1)
    const textSize = readMainSize(
      longParagraphs.flatMap((paragraph) => paragraph.lines.flatMap((line) => line.runs)),
      readMainSize(runs, 0),
    )
    const textParagraphs = longParagraphs.filter(({ size }) => isSimilarSize(size, textSize))
    const hyphenatedWords = readHyphenatedWords(lines)
    for (const paragraph of paragraphs) {
      paragraph.lines.forEach((line, index) => {
        const text = line.runs.map(({ element }) => covered.texts.get(element) ?? "").join("")
        if (text.trim() !== "") {
          selected.push({
            layer,
            paragraph,
            line,
            index,
            text,
            reachesLineEnd: coversLineEnd(line, covered, range),
            textSize,
            textParagraphs,
            hyphenatedWords,
          })
        }
      })
    }
  }
  if (firstDirection === "turned" || lastDirection === "turned") {
    return null
  }
  return { lines: selected, takesInTurned }
}

// A page whose text is mostly turned round, such as a table set sideways or a
// landscape page, rather than a page with a stamp or a label turned round.
function isMostlyTurned(elements: readonly Element[]) {
  let across = 0
  let turned = 0
  for (const element of elements) {
    const length = element.textContent?.trim().length ?? 0
    if (length === 0) {
      continue
    }
    const direction = readRunDirection(element)
    if (direction === "across") {
      across += length
    } else if (direction === "turned") {
      turned += length
    }
  }
  return turned > across
}

interface CoveredRuns {
  /** The part of each run's text the range covers, for the runs it touches. */
  texts: Map<Element, string>
  /** The last run the range touches, which it may cover only in part. */
  last: Element | undefined
}

// The runs of a layer that a range touches: the runs are in document order,
// so they are the ones from the first it touches to the last, and it covers
// those in between whole. Browsers find where a node is for a range by
// counting the siblings before it, and pdf.js puts most of a page's runs under
// one parent, so asking the range about every run would take time growing with
// the square of their number. Two binary searches ask about a few.
function readCoveredRuns(elements: readonly Element[], range: Range): CoveredRuns {
  const first = findFirstIndex(elements, (element) => placeInRange(element, range) >= 0)
  const end = findFirstIndex(elements, (element) => placeInRange(element, range) > 0)
  const texts = new Map<Element, string>()
  elements.slice(first, end).forEach((element, index) => {
    const isEdge = index === 0 || first + index === end - 1
    texts.set(element, isEdge ? readSelectedText(element, range) : (element.textContent ?? ""))
  })
  return { texts, last: end > first ? elements[end - 1] : undefined }
}

// Where a run is against a range: before it (-1), touching it (0) or after it (1).
function placeInRange(element: Element, range: Range) {
  if (range.intersectsNode(element)) {
    return 0
  }
  return range.comparePoint(element, 0) < 0 ? -1 : 1
}

// The first index whose element passes, where every element that passes comes
// after every element that doesn't.
function findFirstIndex(elements: readonly Element[], passes: (element: Element) => boolean) {
  let low = 0
  let high = elements.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    const element = elements[middle]
    if (element && passes(element)) {
      high = middle
    } else {
      low = middle + 1
    }
  }
  return low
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

// Text that runs any other way is passed over, so a stamp in the margin
// doesn't break the lines it is drawn among.
function readRuns(elements: readonly Element[]): Run[] {
  const runs: Run[] = []
  for (const element of elements) {
    const text = element.textContent ?? ""
    if (text === "") {
      continue
    }
    if (text.trim() === "") {
      runs.push({ element, box: null })
      continue
    }
    if (readRunDirection(element) !== "across") {
      continue
    }

    const { left, right, top, bottom } = element.getBoundingClientRect()
    if (right > left && bottom > top) {
      runs.push({ element, box: { left, right, top, bottom } })
    }
  }
  return runs
}

// pdf.js gives each run the direction of its text, rtl for Hebrew or Arabic
// and ttb for vertical CJK, and turns a run drawn at an angle with a --rotate
// property (versions before 4 with a rotate() in the transform). A run turned
// a right angle is a stamp in the margin, a label in a figure, or a number or
// a Latin word in vertical Japanese; one at any other angle is a line of a
// skewed scan.
function readRunDirection(element: Element): RunDirection {
  const direction = element.getAttribute("dir")
  if (direction === "rtl" || direction === "ttb") {
    return "other"
  }
  const style = element instanceof HTMLElement ? element.style : null
  const rotate =
    style?.getPropertyValue("--rotate") || ROTATE_REGEX.exec(style?.transform ?? "")?.[1] || "0"
  const angle = Number.parseFloat(rotate)
  const quarterTurns = Math.round(angle / 90)
  if (!Number.isFinite(angle) || Math.abs(angle - quarterTurns * 90) > MAX_SLANT) {
    return "other"
  }
  return quarterTurns % 4 === 0 ? "across" : "turned"
}

// A page shown turned, which pdf.js does with a rotate() on the whole layer.
// Browsers give a computed transform as none or a matrix, and a matrix keeps
// the page upright when it only scales and moves it.
function isTurnedTransform(transform: string) {
  if (transform === "" || transform === "none") {
    return false
  }
  const matrix = /^matrix\(([^)]*)\)$/.exec(transform)
  if (!matrix?.[1]) {
    return true
  }
  const [a = 0, b = 0, c = 0, d = 0] = matrix[1].split(",").map(Number)
  return !(a > 0 && d > 0 && Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6)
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

// A box's height to the nearest half pixel, so that the runs of one size have
// the same one.
function readSize(box: Box) {
  return Math.round(boxHeight(box) * 2) / 2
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
    each.size = readMainSize(each.runs, each.height)
  }
  return lines
}

// The height that the most characters in some runs have.
function readMainSize(runs: readonly Run[], fallback: number) {
  const lengthBySize = new Map<number, number>()
  for (const { element, box } of runs) {
    if (box) {
      const size = readSize(box)
      lengthBySize.set(size, (lengthBySize.get(size) ?? 0) + (element.textContent?.length ?? 0))
    }
  }

  let mainSize = fallback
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

function isSmaller(a: number, b: number) {
  return a < b && !isSimilarSize(a, b)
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

    paragraph = { lines: [line], left: line.left, right: line.right, size: line.size }
    paragraphs.push(paragraph)
  }

  for (const each of paragraphs) {
    each.size = readMainSize(
      each.lines.flatMap(({ runs }) => runs),
      each.size,
    )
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

// Whether a range goes on to the end of a line: it covers the line's last run
// whole, or it ends at that run's end.
function coversLineEnd(line: Line, { texts, last }: CoveredRuns, range: Range) {
  const lastRun = line.runs.findLast(({ box }) => box)
  if (!lastRun || !texts.has(lastRun.element)) {
    return false
  }
  if (lastRun.element !== last) {
    return true
  }
  const lastText = readTextNodes(lastRun.element).at(-1)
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

// The words with a hyphen inside a line of a page, in lower case, as pairs of
// the parts on either side of each hyphen: self-attention, and state-of and
// of-the and the-art for state-of-the-art.
function readHyphenatedWords(lines: readonly Line[]) {
  const words = new Set<string>()
  for (const line of lines) {
    const text = cleanText(readLineText(line)).replace(UNSPACED_REGEX, " ")
    for (const [word] of text.matchAll(HYPHENATED_WORD_REGEX)) {
      const parts = word.toLowerCase().split(INNER_HYPHEN_REGEX)
      for (let index = 1; index < parts.length; index++) {
        words.add(`${parts[index - 1]}-${parts[index]}`)
      }
    }
  }
  return words
}

// A line ending in a word broken at a hyphen, such as learn- before ing, is
// mended. A hyphen a line break can't have put there stays: the line runs on
// into the next with nothing between them. That is a hyphen in a word with
// another of its own, such as state-of- before the-art, as TeX breaks such a
// word nowhere else, one in a web address, one after a part that a line break
// doesn't leave of a word, as in k-means, α-helix or CNN-based, and one in a
// word the page spells with it elsewhere, as self-attention. A word ends at a
// Chinese or Japanese character as at a space: in 沿x- before axis方向 it is x-.
function readLineJoin(
  line: string,
  nextLine: string,
  hyphenatedWords: ReadonlySet<string>,
): LineJoin {
  if (ENDS_WITH_WORD_HYPHEN_REGEX.test(line) && STARTS_LOWERCASE_REGEX.test(nextLine)) {
    const words = line.slice(0, -1).replace(UNSPACED_REGEX, " ")
    const lastWord = words.slice(words.lastIndexOf(" ") + 1)
    const [firstWord = "", secondWord = ""] = nextLine.replace(UNSPACED_REGEX, " ").split(" ", 2)
    // A hyphen left hanging for a later word stays, with the space after it.
    const follower = firstWord.replace(TRAILING_PUNCTUATION_REGEX, "")
    if (
      SUSPENDED_HYPHEN_FOLLOWERS.has(follower) ||
      (SUSPENDED_HYPHEN_FOLLOWERS_BEFORE_COMPOUND.has(follower) && HYPHEN_REGEX.test(secondWord))
    ) {
      return "space"
    }
    const lastPart = WORD_END_REGEX.exec(lastWord)?.[0] ?? ""
    const firstPart = WORD_START_REGEX.exec(firstWord)?.[0] ?? ""
    return HYPHEN_REGEX.test(lastWord) ||
      HYPHEN_REGEX.test(firstWord) ||
      ADDRESS_REGEX.test(lastWord) ||
      isWholeWordPart(lastPart, firstPart) ||
      hyphenatedWords.has(`${lastPart}-${firstPart}`.toLowerCase())
      ? "close"
      : "mend"
  }
  return ENDS_UNSPACED_REGEX.test(line) || STARTS_UNSPACED_REGEX.test(nextLine) ? "close" : "space"
}

// Whether the part of a word before a hyphen at a line end is more than a
// line break leaves of a word, so the hyphen is the word's own. That is a
// part of one letter (k-means, α-helix, Т-образный), as hyphenation leaves at
// least two letters before a break in nearly every language, but not a Greek
// letter before more Greek, as Greek hyphenation may leave one. It is also a
// part with a capital after its first letter or a digit (CNN-based,
// 3D-aware), as hyphenation hardly ever breaks a name or an acronym to go on
// in lower case, and TeX doesn't hyphenate a word with a digit.
function isWholeWordPart(part: string, nextPart: string) {
  return ONE_LETTER_REGEX.test(part)
    ? !(GREEK_REGEX.test(part) && GREEK_REGEX.test(nextPart))
    : CAPITAL_INSIDE_OR_DIGIT_REGEX.test(part)
}

function readLineTexts(paragraph: Paragraph, hyphenatedWords: ReadonlySet<string>): LineText[] {
  const texts = paragraph.lines.map((line) => cleanText(readLineText(line)))
  return texts.map((text, index) => {
    const nextText = texts[index + 1]
    return {
      text,
      join: nextText === undefined ? undefined : readLineJoin(text, nextText, hyphenatedWords),
    }
  })
}

// Lines of a paragraph, or the parts of them a selection covers, joined into
// running text. A part joins the way its whole line does, so a selection
// joins the way its paragraph does and is always in it. A part that goes on to
// a mended hyphen, as one that starts or ends on it does, leaves it out.
function joinLines(lines: readonly (LineText & { reachesLineEnd: boolean })[]) {
  let joined = ""
  let separator = ""
  for (const { text, join, reachesLineEnd } of lines) {
    const part = join === "mend" && reachesLineEnd ? text.slice(0, -1) : text
    if (part === "") {
      continue
    }
    joined = joined === "" ? part : joined + separator + part
    separator = join === "space" ? " " : ""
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
      groups.push({
        paragraph: line.paragraph,
        lines: [line],
        lineTexts: readLineTexts(line.paragraph, line.hyphenatedWords),
      })
    }
  }
  return groups
}

function joinSelectedParagraph({ lines, lineTexts }: SelectedParagraph) {
  return joinLines(
    lines.map(({ index, text, reachesLineEnd }) => ({
      text: cleanText(text),
      join: lineTexts[index]?.join,
      reachesLineEnd,
    })),
  )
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
    group.lineTexts.map((lineText, index) => ({ group, lineText, index })),
  )
  // The lines from `from` to `to` joined into their paragraphs, in one pass, as
  // each paragraph's lines are next to each other.
  const join = (from: number, to: number) => {
    const paragraphs: string[] = []
    let start = from
    for (let end = from; end <= to; end++) {
      if (end === to || lines[end + 1]?.group !== lines[end]?.group) {
        const paragraph = joinLines(
          lines
            .slice(start, end + 1)
            .map(({ lineText }) => ({ ...lineText, reachesLineEnd: true })),
        )
        if (paragraph !== "") {
          paragraphs.push(paragraph)
        }
        start = end + 1
      }
    }
    return paragraphs
  }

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
