import type { MangaBlock } from "@read-frog/api-contract"

// Sets a translation into the place the original lettering took, from what the server says
// of each block: its box, angle, writing direction, line count and speech bubble. A port of
// the typesetter the manga tests were judged with (read-frog-manga-ocr-test/tools/typeset_v1.py),
// which only set Chinese: this one measures with the browser's fonts, and keeps words whole in
// the languages that have to.

/** x0, y0, x1, y1 in the page's own pixels. */
type MangaBox = MangaBlock["box"]

/** Vertical forms of the punctuation a column turns. */
const VERTICAL_FORMS: Record<string, string> = {
  "，": "︐",
  "、": "︑",
  "。": "︒",
  "：": "︓",
  "；": "︔",
  "！": "︕",
  "？": "︖",
  "…": "︙",
  "‥": "︰",
  "—": "︱",
  "―": "︱",
  "─": "︱",
  "－": "︱",
  // As heavy as the kana around it, which "︱" isn't.
  ー: "丨",
  "（": "︵",
  "）": "︶",
  "(": "︵",
  ")": "︶",
  "「": "﹁",
  "」": "﹂",
  "『": "﹃",
  "』": "﹄",
  "《": "︽",
  "》": "︾",
  "〈": "︿",
  "〉": "﹀",
  "【": "︻",
  "】": "︼",
  "“": "﹁",
  "”": "﹂",
  ",": "︐",
  ".": "︒",
  "!": "︕",
  "?": "︖",
  "~": "︴",
  "～": "︴",
  "〜": "︴",
}

/** What never starts a line, but for a quote that opens: it stays at the end of the one before. */
const NO_LINE_START = new Set(
  "，。！？、：；…‥）」』》〉】”’»›,.!?:;)]~～〜ー々ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ",
)
/** The same for a column, where some of them are turned. */
const NO_COLUMN_START = new Set(
  [...NO_LINE_START].flatMap((char) => [char, VERTICAL_FORMS[char] ?? char]),
)
/** What ends with an opening quote or bracket, or is one and spaces: no line or column ends there. */
const OPENS_AT_END = /[\p{Ps}\p{Pi}]$|^[\p{Ps}\p{Pi}]+ +$/u

/** Scripts that take a hyphen where a word is cut. */
const HYPHENATED = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}]/u
/** Scripts that put no space between words, and still don't break inside one. */
const UNSPACED = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u

const MIN_FONT_PX = 10
const MAX_FONT_PX = 72
const LINE_HEIGHT = 1.25
const VERTICAL_STEP = 1.06
const COLUMN_WIDTH = 1.22
/** Blocks of lines that just fit inside an oval, as parts of its width and height. */
const OVAL_FITS = [
  [0.82, 0.57],
  [0.9, 0.43],
] as const

/** The server takes lettering for turned only when most of its lines are this much longer than high. */
const TURNED_LINE_ASPECT = 2.5
/** The lengths of line to try for turned text, as parts of the longest its box has room for. */
const TURNED_LENGTHS = [0.95, 0.88, 0.8, 0.72, 0.64, 0.56, 0.48, 0.4, 0.32]

/**
 * A text is about as large as the original down to this part of `originalSize`: a box often holds more
 * than its lines, which makes them look higher than they were.
 */
const SIZE_OF_ESTIMATE = 0.8

/** The width of `text` set at `size` px. */
export type MeasureText = (text: string, size: number) => number

interface Area {
  width: number
  height: number
  centerX: number
  centerY: number
}

export interface TypesetLayout {
  mode: "horizontal" | "vertical"
  /** Font size, in the page's pixels. */
  size: number
  /** The lines, top to bottom; for vertical text, each column's cells, right to left. */
  lines: string[][]
  /** The centre of the text, in the page's pixels. */
  centerX: number
  centerY: number
  /** The text's size before it is turned. */
  width: number
  height: number
  /** Degrees clockwise. */
  angle: number
  /** The outline's width, 0 for none. */
  strokeWidth: number
}

/** About the smallest lettering that can still be read with the whole page on a screen. */
export function readableFontSize(pageWidth: number, pageHeight: number): number {
  return Math.max(MIN_FONT_PX, Math.min(pageWidth, pageHeight) / 80)
}

/** Whether a language sets manga text in columns: Chinese and Japanese do. */
export function writesInColumns(targetLanguage: string): boolean {
  const code = targetLanguage.toLowerCase()
  return ["zh", "ja", "cmn", "yue", "jpn", "zho"].some(
    (prefix) => code === prefix || code.startsWith(`${prefix}-`),
  )
}

/** Characters that break anywhere: the CJK scripts and their punctuation. */
function breaksAnywhere(char: string): boolean {
  return /[⺀-鿿가-힯豈-﫿︰-﹏＀-￯　-〿]/u.test(char)
}

/** Straight quotes don't tell which of them opens, and may not end a line: curly ones do. */
function curlQuotes(text: string): string {
  return breaksAnywhere(text) ? text.replaceAll(/"([^"]*)"/g, "“$1”") : text
}

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" })
const characterSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })

/** The words of a text without spaces, each with the punctuation that belongs to it. */
function unspacedWords(text: string): string[] {
  const words: string[] = []
  for (const { segment, isWordLike } of wordSegmenter.segment(text)) {
    const before = words.at(-1)
    const opens = /^[\p{Ps}\p{Pi}]/u.test(segment)
    if (before && ((!isWordLike && !opens) || !/[\p{L}\p{N}]/u.test(before))) {
      words[words.length - 1] = before + segment
    } else {
      words.push(segment)
    }
  }
  return words
}

/** Whether a line may end between a word and what follows it without a space. */
function endsWord(word: string, next: string): boolean {
  if (/[ ，。、！？：；）」』》～]$/u.test(word)) return true
  return /\p{L}(?:[-‐–—]|\.{2,}|…+)$/u.test(word) && /\p{L}/u.test(next)
}

/**
 * What a line may break between: each CJK character on its own, a word with the spaces after
 * it, and punctuation glued to what comes before where it may not start a line, or to what comes
 * after where it may not end one.
 */
export function lineTokens(text: string): string[] {
  const tokens: string[] = []
  let word = ""
  const add = (token: string) => {
    if (OPENS_AT_END.test(tokens.at(-1) ?? "")) tokens[tokens.length - 1] += token
    else tokens.push(token)
  }
  const flush = () => {
    if (word) for (const part of UNSPACED.test(word) ? unspacedWords(word) : [word]) add(part)
    word = ""
  }
  const chars = Array.from(text)
  for (const [index, char] of chars.entries()) {
    // What closes a quote in one language opens it in another, or is an apostrophe: ”Hej”, ’em.
    const startsWord =
      /\p{Pf}/u.test(char) &&
      !chars[index - 1]?.trim() &&
      /[\p{L}\p{N}]/u.test(chars[index + 1] ?? "")
    if (char === "\n") {
      flush()
      tokens.push("\n")
    } else if (NO_LINE_START.has(char) && !startsWord && (word || tokens.length > 0)) {
      if (word) word += char
      else if (tokens.at(-1) !== "\n") tokens[tokens.length - 1] += char
      else word = char
    } else if (breaksAnywhere(char)) {
      flush()
      add(char)
    } else if (char === " ") {
      if (!word && tokens.length > 0 && tokens.at(-1) !== "\n") tokens[tokens.length - 1] += char
      else word += char
      flush()
    } else {
      if (endsWord(word, char)) flush()
      word += char
    }
  }
  flush()
  return tokens
}

/** What a cut without a hyphen counts as against one with it, when choosing between layouts. */
const BAD_CUT = 100

/** Cuts a word too wide for the line, with a hyphen between two letters wherever it can. */
function cutWord(word: string, size: number, width: number, measure: MeasureText) {
  const pieces: string[] = []
  let cuts = 0
  let rest = Array.from(characterSegmenter.segment(word), ({ segment }) => segment)
  while (rest.length > 1 && measure(rest.join("").trimEnd(), size) > width) {
    let cut = 1
    let hyphen = ""
    for (let at = 1; at < rest.length; at++) {
      const piece = rest.slice(0, at).join("")
      if (measure(piece, size) > width) break
      // Two letters at least on either side.
      const around = rest.slice(Math.max(0, at - 2), at + 2)
      const inWord = around.length === 4 && around.every((char) => HYPHENATED.test(char))
      if (inWord && measure(`${piece}-`, size) <= width) {
        cut = at
        hyphen = "-"
      } else if (!hyphen) {
        cut = at
      }
    }
    pieces.push(rest.slice(0, cut).join("") + hyphen)
    cuts += hyphen ? 1 : BAD_CUT
    rest = rest.slice(cut)
  }
  pieces.push(rest.join(""))
  return { pieces, cuts }
}

/** Fills lines with tokens, and tells what it took: 1 for each hyphen, `BAD_CUT` without one. */
export function wrapHorizontal(
  tokens: string[],
  size: number,
  width: number,
  measure: MeasureText,
): { lines: string[]; cuts: number } {
  const lines: string[] = []
  let line = ""
  let cuts = 0
  for (const token of tokens) {
    if (token === "\n") {
      lines.push(line.trimEnd())
      line = ""
      continue
    }
    if (measure((line + token).trimEnd(), size) <= width) {
      line += token
      continue
    }
    if (line.trim()) lines.push(line.trimEnd())
    line = token.trimStart()
    if (measure(token.trimEnd(), size) > width) {
      const word = cutWord(token, size, width, measure)
      cuts += word.cuts
      lines.push(...word.pieces.slice(0, -1))
      line = word.pieces.at(-1)!.trimStart()
    }
  }
  if (line.trim()) lines.push(line.trimEnd())
  return { lines, cuts }
}

/**
 * Fits a text into one of the areas: with as few words cut as a readable size allows, and then
 * as large as it goes. Smaller than that only when nothing fits at a readable size, or only with
 * a word cut where no hyphen goes.
 */
export function fitHorizontal(
  text: string,
  areas: Area[],
  sourceSize: number,
  readableSize: number,
  measure: MeasureText,
  limit = Number.POSITIVE_INFINITY,
): { size: number; lines: string[]; area: Area } {
  const tokens = lineTokens(text)
  for (const [smallest, mostCuts] of [
    [readableSize, BAD_CUT - 1],
    [MIN_FONT_PX, Number.POSITIVE_INFINITY],
  ] as const) {
    let best: { size: number; lines: string[]; area: Area; cuts: number } | null = null
    for (const area of areas) {
      for (let size = Math.min(largestSize(sourceSize, area), limit); size >= smallest; size--) {
        if (best?.cuts === 0 && size <= best.size) break
        const { lines, cuts } = wrapHorizontal(tokens, size, area.width, measure)
        if (
          cuts > mostCuts ||
          lines.length * size * LINE_HEIGHT > area.height ||
          lines.some((line) => measure(line, size) > area.width * 1.04)
        ) {
          continue
        }
        if (!best || cuts < best.cuts || (cuts === best.cuts && size > best.size)) {
          best = { size, lines, area, cuts }
        }
      }
    }
    if (best) return best
  }
  const area = areas[0]!
  return {
    size: MIN_FONT_PX,
    lines: wrapHorizontal(tokens, MIN_FONT_PX, area.width, measure).lines,
    area,
  }
}

/** A mark inside a number or a word ends nothing: "8,000", "3.5", "No.1". */
const INNER_MARK =
  /(?<=[\p{Script=Latin}\p{Nd}])[.．](?=[\p{Script=Latin}\p{Nd}])|(?<=\p{Nd})[,，](?=\p{Nd}{3}(?!\p{Nd}))/u
const COLUMN_CELL = new RegExp(
  `(?<!\\d)\\d{1,2}(?!\\d)|\\.{2,3}|(${INNER_MARK.source})|[^\\n]`,
  "gu",
)

/**
 * A column's cells: one character each, except that a number of one or two digits stays whole,
 * and dots in a row are an ellipsis.
 */
export function columnCells(text: string): string[] {
  // The pattern goes by code points, and an accent or a part of an emoji is one too.
  const starts = new Set(Array.from(characterSegmenter.segment(text), ({ index }) => index))
  const cells: string[] = []
  for (const { 0: match, 1: innerMark, index } of text.matchAll(COLUMN_CELL)) {
    const turned = VERTICAL_FORMS[match.startsWith("..") ? "…" : match] ?? match
    const cell = innerMark?.normalize("NFKC") ?? turned
    if (starts.has(index)) cells.push(cell)
    else cells[cells.length - 1] += cell
  }
  return cells
}

/** One of a number, or of a word in Latin letters. Any other "." or "," is turned by now. */
const WORD_CELL = /^[\p{Script=Latin}\p{M}\p{Nd}.,]+$/u

/**
 * Cells that stay in one column: a mark that opens something with the one after it, and those of
 * a word, unless it is `cut`.
 */
function columnWords(cells: string[], cut = false): string[][] {
  const words: string[][] = []
  for (const cell of cells) {
    const before = words.at(-1)?.at(-1) ?? ""
    const inWord = !cut && WORD_CELL.test(before) && WORD_CELL.test(cell)
    if (inWord || OPENS_AT_END.test(before)) words.at(-1)!.push(cell)
    else words.push([cell])
  }
  return words
}

/**
 * Fits a text into columns, as large as it goes: with every word whole if there is a readable size
 * for that, and otherwise with those longer than a column cut where it ends.
 */
export function fitVertical(
  text: string,
  width: number,
  height: number,
  maxSize: number,
  readableSize: number,
): { size: number; columns: string[][] } {
  const cells = columnCells(text)
  const words = columnWords(cells)
  const longestWord = Math.max(...words.map((word) => word.length))
  const split = (perColumn: number) => {
    const columns: string[][] = [[]]
    let index = 0
    let end = perColumn
    for (const word of words) {
      const parts = word.length > perColumn ? columnWords(word, true) : [word]
      for (const part of parts) {
        if (index > 0 && index + part.length > end && !NO_COLUMN_START.has(part[0]!)) {
          columns.push([])
          end = Math.min(index, end) + perColumn
        }
        columns.at(-1)!.push(...part)
        index += part.length
      }
    }
    return columns
  }
  for (const [smallest, shortest] of [
    [readableSize, longestWord],
    [MIN_FONT_PX, 1],
  ] as const) {
    for (let size = Math.floor(maxSize); size >= smallest; size--) {
      const step = size * VERTICAL_STEP
      const most = Math.max(1, Math.floor(height / step))
      // As many columns, evened out, so the last doesn't hold one stray character: each longer by
      // no more than a word may lack to stay whole.
      const even = Math.ceil(cells.length / Math.ceil(cells.length / most))
      const longest = Math.min(most, even + longestWord - 1)
      for (let perColumn = Math.max(even, shortest); perColumn <= longest; perColumn++) {
        const columns = split(perColumn)
        const tallest = Math.max(...columns.map((column) => column.length))
        if (columns.length * size * COLUMN_WIDTH <= width && tallest * step <= height * 1.08) {
          return { size, columns }
        }
      }
    }
  }
  const step = MIN_FONT_PX * VERTICAL_STEP
  return { size: MIN_FONT_PX, columns: split(Math.max(1, Math.floor(height / step))) }
}

function turn(angle: number) {
  const theta = (Math.abs(angle) * Math.PI) / 180
  return { cos: Math.cos(theta), sin: Math.sin(theta) }
}

/** An area centred where the original was, or as near to there as keeps it inside the bubble. */
function areaInBubble(bubble: MangaBox, box: MangaBox, width: number, height: number): Area {
  const [x0, y0, x1, y1] = bubble
  // With a margin, as far as the area leaves room for one.
  const reachX = Math.min(width / 2 + (x1 - x0) * 0.06, (x1 - x0) / 2)
  const reachY = Math.min(height / 2 + (y1 - y0) * 0.06, (y1 - y0) / 2)
  return {
    width,
    height,
    centerX: Math.min(Math.max((box[0] + box[2]) / 2, x0 + reachX), x1 - reachX),
    centerY: Math.min(Math.max((box[1] + box[3]) / 2, y0 + reachY), y1 - reachY),
  }
}

/** Where upright text may go: its box, a little more, or most of its bubble when alone in it. */
function textArea(box: MangaBox, bubble: MangaBox | null, sharesBubble: boolean): Area {
  const [x0, y0, x1, y1] = box
  const boxWidth = x1 - x0
  const boxHeight = y1 - y0
  const centerX = (x0 + x1) / 2
  const centerY = (y0 + y1) / 2
  const width = boxWidth * 1.1
  const height = boxHeight * 1.1
  if (!bubble || sharesBubble) return { width, height, centerX, centerY }
  // Alone in its bubble, the text may take most of it, centred near where the original was.
  const bubbleWidth = bubble[2] - bubble[0]
  const bubbleHeight = bubble[3] - bubble[1]
  return areaInBubble(
    bubble,
    box,
    Math.min(Math.max(width, bubbleWidth * 0.66), bubbleWidth * 0.82),
    Math.min(Math.max(height, bubbleHeight * 0.66), bubbleHeight * 0.82),
  )
}

/**
 * Where turned text may go: shapes that, turned, just fit in its box and a little more, from one long
 * line to a narrow stack. The box doesn't tell which of them the original had. Working that out from
 * its sides makes much of a little: a heart beside the text, or a corner the box cuts off, can leave
 * half the height.
 */
function turnedAreas(box: MangaBox, angle: number): Area[] {
  const { cos, sin } = turn(angle)
  const boxWidth = (box[2] - box[0]) * 1.1
  const boxHeight = (box[3] - box[1]) * 1.1
  const longest = Math.min(boxWidth / cos, boxHeight / sin)
  return TURNED_LENGTHS.map((part) => {
    const width = longest * part
    return {
      width,
      height: Math.min((boxHeight - width * sin) / cos, (boxWidth - width * cos) / sin),
      centerX: (box[0] + box[2]) / 2,
      centerY: (box[1] + box[3]) / 2,
    }
  })
}

/**
 * The most a line of turned lettering can have been high, going by its box and its number of lines:
 * the least length that lines have leaves the most height.
 */
function turnedLineHeight(box: MangaBox, angle: number, lineCount: number): number {
  const { cos, sin } = turn(angle)
  return Math.min(
    (box[3] - box[1]) / (lineCount * cos + TURNED_LINE_ASPECT * sin),
    (box[2] - box[0]) / (lineCount * sin + TURNED_LINE_ASPECT * cos),
  )
}

/** The part of a bubble that is nearer to one text than to the others in it. */
function shareOfBubble(bubble: MangaBox, box: MangaBox, others: MangaBox[]): MangaBox {
  let [x0, y0, x1, y1] = bubble
  for (const other of others) {
    const left = box[0] - other[2]
    const right = other[0] - box[2]
    const above = box[1] - other[3]
    const below = other[1] - box[3]
    const gap = Math.max(left, right, above, below)
    if (gap === left) x0 = Math.max(x0, box[0] - gap / 2)
    else if (gap === right) x1 = Math.min(x1, box[2] + gap / 2)
    else if (gap === above) y0 = Math.max(y0, box[1] - gap / 2)
    else y1 = Math.min(y1, box[3] + gap / 2)
  }
  return [x0, y0, x1, y1]
}

/**
 * Where lines may go in a bubble that was lettered in columns: over the width the columns left
 * free, and the wider the lower, or the corners would stick out of a round bubble.
 */
function lineAreas(box: MangaBox, bubble: MangaBox, others: MangaBox[]): Area[] {
  const share = shareOfBubble(bubble, box, others)
  let width = share[2] - share[0]
  let height = share[3] - share[1]
  if (others.length > 0) {
    // One oval of a double bubble: how large it is, only its lettering tells.
    width = Math.min(width, (box[2] - box[0]) * 1.8)
    height = Math.min(height, (box[3] - box[1]) * 1.35)
  }
  // Lettering off the middle: the rest of the bubble's box is then its spikes or its tail.
  const center = (box[0] + box[2]) / 2
  const room = 2 * Math.min(center - bubble[0], bubble[2] - center)
  return OVAL_FITS.map(([wide, high]) =>
    areaInBubble(share, box, Math.min(width * wide, room), height * high),
  )
}

/** The size to start from: a little over the original's, as far as the area has room for it. */
function largestSize(sourceSize: number, area: Area): number {
  return Math.floor(Math.max(12, Math.min(sourceSize * 1.25, area.width, area.height, MAX_FONT_PX)))
}

/** The size of the original's letters, going by its box and its number of lines. */
function originalSize({
  box,
  angle,
  vertical,
  lineCount,
}: Pick<MangaBlock, "box" | "angle" | "vertical" | "lineCount">): number {
  const [x0, y0, x1, y1] = box
  const lines = Math.max(1, lineCount)
  const lineHeight = angle
    ? turnedLineHeight(box, angle, lines)
    : (vertical ? x1 - x0 : y1 - y0) / lines
  return lineHeight * 0.82
}

/** Lays a block's translation out; null for a block without one. */
export function typesetBlock(
  block: Pick<
    MangaBlock,
    "box" | "angle" | "vertical" | "lineCount" | "bubble" | "outline" | "text"
  >,
  options: {
    /** The boxes of the other blocks in the same bubble. */
    others: MangaBox[]
    /** Whether vertical lettering stays in columns. */
    columns: boolean
    /** The largest size it may have. */
    limit?: number
    readableSize: number
    measure: MeasureText
  },
): TypesetLayout | null {
  const text = curlQuotes(block.text?.trim() ?? "")
  if (!text) return null
  const areas = block.angle
    ? turnedAreas(block.box, block.angle)
    : [textArea(block.box, block.bubble, options.others.length > 0)]
  const sourceSize = originalSize(block)
  const limit = options.limit ?? Number.POSITIVE_INFINITY
  const upright = block.vertical && !block.angle

  if (upright && options.columns) {
    const area = areas[0]!
    const { size, columns } = fitVertical(
      text,
      area.width,
      area.height,
      Math.min(largestSize(sourceSize, area), limit),
      options.readableSize,
    )
    return {
      mode: "vertical",
      size,
      lines: columns,
      centerX: area.centerX,
      centerY: area.centerY,
      width: columns.length * size * COLUMN_WIDTH,
      height: Math.max(...columns.map((column) => column.length)) * size * VERTICAL_STEP,
      angle: 0,
      strokeWidth: block.outline ? Math.max(2, Math.floor(size / 9)) : 0,
    }
  }
  if (upright && block.bubble) {
    areas.push(...lineAreas(block.box, block.bubble, options.others))
  }
  const fit = fitHorizontal(
    text,
    areas,
    sourceSize,
    options.readableSize,
    options.measure,
    // The size of turned lettering is the most it can have been: nothing goes on top.
    block.angle ? Math.min(Math.max(12, Math.floor(sourceSize)), limit) : limit,
  )
  return {
    mode: "horizontal",
    size: fit.size,
    lines: fit.lines.map((line) => [line]),
    centerX: fit.area.centerX,
    centerY: fit.area.centerY,
    width: Math.max(...fit.lines.map((line) => options.measure(line, fit.size))),
    height: fit.lines.length * fit.size * LINE_HEIGHT,
    angle: block.angle,
    strokeWidth: block.outline ? Math.max(2, Math.floor(fit.size / 9)) : 0,
  }
}

/**
 * How far a text reaches from its centre in the direction of `axis`, in degrees: with the space its
 * lines have around them, or only its letters.
 */
function reach(layout: TypesetLayout, axis: number, lettersOnly = false): number {
  const { cos, sin } = turn(layout.angle - axis)
  let { width, height } = layout
  if (lettersOnly) {
    if (layout.mode === "vertical") width -= layout.size * (COLUMN_WIDTH - 1)
    else height -= layout.size * (LINE_HEIGHT - 1)
  }
  return (width * Math.abs(cos) + height * Math.abs(sin)) / 2
}

type SetBlock = { block: MangaBlock; layout: TypesetLayout }
type Move = { x: number; y: number }

/**
 * How far `other` has to move for two texts to be apart, in the direction where that is the least;
 * null when they are apart.
 */
function overlap(one: TypesetLayout, other: TypesetLayout, lettersOnly = false): Move | null {
  let least = Number.POSITIVE_INFINITY
  let move = { x: 0, y: 0 }
  for (const axis of [one.angle, one.angle + 90, other.angle, other.angle + 90]) {
    const theta = (axis * Math.PI) / 180
    const [cos, sin] = [Math.cos(theta), Math.sin(theta)]
    const distance = (other.centerX - one.centerX) * cos + (other.centerY - one.centerY) * sin
    const depth =
      reach(one, axis, lettersOnly) + reach(other, axis, lettersOnly) - Math.abs(distance)
    if (depth <= 0) return null
    if (depth < least) {
      least = depth
      const by = distance < 0 ? -depth : depth
      move = { x: by * cos, y: by * sin }
    }
  }
  return move
}

/** Which part of a move a text can make without leaving the room its box gives it. */
function partInRoom({ block, layout }: SetBlock, { x, y }: Move): number {
  const [x0, y0, x1, y1] = block.box
  const movedX = Math.sign(x) * (layout.centerX - (x0 + x1) / 2)
  const movedY = Math.sign(y) * (layout.centerY - (y0 + y1) / 2)
  const roomX = Math.max(0, (x1 - x0) * 0.55 - reach(layout, 0) - movedX)
  const roomY = Math.max(0, (y1 - y0) * 0.55 - reach(layout, 90) - movedY)
  // To half a pixel: one without room across can still move straight down.
  return Math.min(1, (roomX + 0.5) / Math.abs(x), (roomY + 0.5) / Math.abs(y))
}

/** Two texts with a move shared between them, or null where their boxes don't have room for it. */
function movedApart(
  [one, other]: [SetBlock, SetBlock],
  { x, y }: Move,
): [SetBlock, SetBlock] | null {
  const back = partInRoom(one, { x: -x, y: -y })
  const on = partInRoom(other, { x, y })
  if (back + on < 1) return null
  const moved = ({ block, layout }: SetBlock, part: number): SetBlock => {
    const centerX = layout.centerX + x * part
    const centerY = layout.centerY + y * part
    return { block, layout: { ...layout, centerX, centerY } }
  }
  return [moved(one, -back / (back + on)), moved(other, on / (back + on))]
}

/**
 * Two texts that meet, set apart. Their originals were, so as long as either is larger than its
 * original, the larger of those gets smaller. Then they move, and go on getting smaller until their
 * boxes have room for that, down to `readableSize` or half the original's size, whichever is less.
 * Where that isn't enough, they stay at about the size of the originals.
 */
function setApart(
  pair: [SetBlock, SetBlock],
  readableSize: number,
  layOut: (block: MangaBlock, limit: number) => TypesetLayout | null,
): [SetBlock, SetBlock] {
  let texts = pair
  let atOriginalSize: [SetBlock, SetBlock] | null = null
  for (;;) {
    const move = overlap(texts[0].layout, texts[1].layout)
    if (!move) return texts
    let larger = texts.filter(
      ({ block, layout }) => layout.size > originalSize(block) * SIZE_OF_ESTIMATE,
    )
    if (larger.length === 0) {
      atOriginalSize ??= texts
      const moved = movedApart(texts, move)
      if (moved) return moved
      larger = texts
    }
    const next = larger.reduce((one, other) => (other.layout.size > one.layout.size ? other : one))
    const limit = next.layout.size - 1
    // Never under the smallest size there is: the text would stay as it is, and this never end.
    const smallest = Math.max(MIN_FONT_PX, Math.min(readableSize, originalSize(next.block) / 2))
    if (limit < smallest) return atOriginalSize ?? texts
    const smaller = { block: next.block, layout: layOut(next.block, limit)! }
    texts = next === texts[0] ? [smaller, texts[1]] : [texts[0], smaller]
  }
}

/**
 * Lays a page's translations out, each where its original stood. Two that are drawn over one another
 * are set apart where `setApart` can. It looks at each two once, so one of them may still end up over
 * a third.
 */
export function typesetBlocks(
  blocks: MangaBlock[],
  options: Omit<Parameters<typeof typesetBlock>[1], "others" | "limit">,
): SetBlock[] {
  const layOut = (block: MangaBlock, limit?: number) => {
    const bubble = block.bubble?.join(",")
    const others = blocks
      .filter((other) => other !== block && bubble && other.bubble?.join(",") === bubble)
      .map((other) => other.box)
    return typesetBlock(block, { ...options, others, limit })
  }
  const set = blocks.flatMap((block) => {
    const layout = layOut(block)
    return layout ? [{ block, layout }] : []
  })
  for (let index = 1; index < set.length; index++) {
    for (let before = 0; before < index; before++) {
      const pair: [SetBlock, SetBlock] = [set[before]!, set[index]!]
      if (!overlap(pair[0].layout, pair[1].layout, true)) continue
      ;[set[before], set[index]] = setApart(pair, options.readableSize, layOut)
    }
  }
  return set
}

export function drawTypesetBlock(
  context: CanvasRenderingContext2D,
  layout: TypesetLayout,
  font: (size: number) => string,
  fill: string,
  stroke: string,
) {
  context.save()
  context.translate(layout.centerX, layout.centerY)
  if (layout.angle) context.rotate((layout.angle * Math.PI) / 180)
  context.textBaseline = "middle"
  context.lineJoin = "round"
  context.fillStyle = fill
  context.strokeStyle = stroke
  context.lineWidth = layout.strokeWidth * 2
  const paint = (text: string, x: number, y: number) => {
    if (layout.strokeWidth) context.strokeText(text, x, y)
    context.fillText(text, x, y)
  }
  if (layout.mode === "horizontal") {
    context.font = font(layout.size)
    context.textAlign = "center"
    const lineHeight = layout.size * LINE_HEIGHT
    layout.lines.forEach(([line], index) => {
      paint(line!, 0, -layout.height / 2 + lineHeight * (index + 0.5))
    })
  } else {
    context.textAlign = "center"
    const step = layout.size * VERTICAL_STEP
    const columnWidth = layout.size * COLUMN_WIDTH
    layout.lines.forEach((column, columnIndex) => {
      const x = layout.width / 2 - columnWidth * (columnIndex + 0.5)
      column.forEach((cell, cellIndex) => {
        // Two digits share a cell: smaller, side by side.
        context.font = font(layout.size)
        const cellWidth = context.measureText(cell).width
        if (cellWidth > layout.size * 1.05) {
          context.font = font(Math.max(8, (layout.size * layout.size) / cellWidth))
        }
        paint(cell, x, -layout.height / 2 + step * (cellIndex + 0.5))
      })
    })
  }
  context.restore()
}
