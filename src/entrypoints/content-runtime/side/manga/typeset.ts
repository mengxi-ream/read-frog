import type { MangaBlock, MangaBox } from "@/utils/manga/contract"

// Sets a translation into the place the original lettering took, from what the server says
// of each block: its box, angle, writing direction, line count and speech bubble. A port of
// the typesetter the manga tests were judged with (read-frog-manga-ocr-test/tools/typeset_v1.py),
// measuring with the browser's fonts, and wrapping words rather than characters in scripts
// that put spaces between words.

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
  "—": "︱",
  "─": "︱",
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
  "“": "﹁",
  "”": "﹂",
  ",": "︐",
  ".": "︒",
  "!": "︕",
  "?": "︖",
  "~": "︴",
  "～": "︴",
}

/** Punctuation that never starts a line: it stays at the end of the one before. */
const NO_LINE_START = new Set("，。！？、：；…）」』》”’,.!?:;)]~～")
/** The same, turned for a column. */
const NO_COLUMN_START = new Set([...NO_LINE_START].map((char) => VERTICAL_FORMS[char] ?? char))

const MIN_FONT_PX = 10
const MAX_FONT_PX = 72
const LINE_HEIGHT = 1.25
const VERTICAL_STEP = 1.06
const COLUMN_WIDTH = 1.22

/** The width of `text` set at `size` px. */
export type MeasureText = (text: string, size: number) => number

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

/**
 * What a line may break between: each CJK character on its own, a word with the spaces after
 * it, and punctuation that may not start a line glued to what comes before.
 */
export function lineTokens(text: string): string[] {
  const tokens: string[] = []
  let word = ""
  const flush = () => {
    if (word) tokens.push(word)
    word = ""
  }
  for (const char of text) {
    if (char === "\n") {
      flush()
      tokens.push("\n")
    } else if (NO_LINE_START.has(char) && (word || tokens.length > 0)) {
      if (word) word += char
      else if (tokens.at(-1) !== "\n") tokens[tokens.length - 1] += char
      else word = char
    } else if (breaksAnywhere(char)) {
      flush()
      tokens.push(char)
    } else if (char === " ") {
      word += char
      flush()
    } else {
      // A space before ends the word that had it.
      if (word.endsWith(" ")) flush()
      word += char
    }
  }
  flush()
  return tokens
}

function breakLongToken(token: string, size: number, width: number, measure: MeasureText) {
  const pieces: string[] = []
  let piece = ""
  for (const char of token) {
    if (piece && measure(piece + char, size) > width) {
      pieces.push(piece)
      piece = char
    } else {
      piece += char
    }
  }
  if (piece) pieces.push(piece)
  return pieces
}

export function wrapHorizontal(
  text: string,
  size: number,
  width: number,
  measure: MeasureText,
): string[] {
  const lines: string[] = []
  let line = ""
  for (const token of lineTokens(text)) {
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
    // A word wider than the whole line goes over several.
    const pieces =
      measure(token.trimEnd(), size) > width ? breakLongToken(token, size, width, measure) : [token]
    for (const piece of pieces.slice(0, -1)) lines.push(piece)
    line = pieces.at(-1)!.trimStart()
  }
  if (line.trim()) lines.push(line.trimEnd())
  return lines
}

export function fitHorizontal(
  text: string,
  width: number,
  height: number,
  maxSize: number,
  measure: MeasureText,
): { size: number; lines: string[] } {
  for (let size = Math.floor(maxSize); size >= MIN_FONT_PX; size--) {
    const lines = wrapHorizontal(text, size, width, measure)
    if (
      lines.length * size * LINE_HEIGHT <= height &&
      lines.every((line) => measure(line, size) <= width * 1.04)
    ) {
      return { size, lines }
    }
  }
  return { size: MIN_FONT_PX, lines: wrapHorizontal(text, MIN_FONT_PX, width, measure) }
}

/** A column's cells: one character each, except that a number of one or two digits stays whole. */
export function columnCells(text: string): string[] {
  const cells: string[] = []
  for (const match of text.matchAll(/(?<!\d)\d{1,2}(?!\d)|[^\n]/gu)) {
    const cell = match[0]
    cells.push(VERTICAL_FORMS[cell] ?? cell)
  }
  return cells
}

export function fitVertical(
  text: string,
  width: number,
  height: number,
  maxSize: number,
): { size: number; columns: string[][] } {
  const cells = columnCells(text)
  const split = (perColumn: number) => {
    const columns: string[][] = []
    for (let index = 0; index < cells.length; index += perColumn) {
      columns.push(cells.slice(index, index + perColumn))
    }
    return columns
  }
  for (let size = Math.floor(maxSize); size >= MIN_FONT_PX; size--) {
    const step = size * VERTICAL_STEP
    let perColumn = Math.max(1, Math.floor(height / step))
    // As many columns, evened out, so the last doesn't hold one stray character.
    const count = Math.ceil(cells.length / perColumn)
    perColumn = Math.max(1, Math.ceil(cells.length / count))
    const columns = split(perColumn)
    for (let index = 1; index < columns.length; index++) {
      while (columns[index]!.length > 0 && NO_COLUMN_START.has(columns[index]![0]!)) {
        columns[index - 1]!.push(columns[index]!.shift()!)
      }
    }
    const filled = columns.filter((column) => column.length > 0)
    const tallest = Math.max(...filled.map((column) => column.length))
    if (filled.length * size * COLUMN_WIDTH <= width && tallest * step <= height * 1.08) {
      return { size, columns: filled }
    }
  }
  const step = MIN_FONT_PX * VERTICAL_STEP
  return { size: MIN_FONT_PX, columns: split(Math.max(1, Math.floor(height / step))) }
}

interface Area {
  width: number
  height: number
  centerX: number
  centerY: number
}

/** Where a block's text may go: its box, a little more, or most of its bubble when alone in it. */
export function textArea(
  box: MangaBox,
  angle: number,
  bubble: MangaBox | null,
  sharesBubble: boolean,
): Area {
  const [x0, y0, x1, y1] = box
  const boxWidth = x1 - x0
  const boxHeight = y1 - y0
  let centerX = (x0 + x1) / 2
  let centerY = (y0 + y1) / 2
  if (angle) {
    // The upright area inside the turned text's box.
    const theta = (Math.abs(angle) * Math.PI) / 180
    const cos2 = Math.max(1e-6, Math.cos(2 * theta))
    let width = Math.max(20, (boxWidth * Math.cos(theta) - boxHeight * Math.sin(theta)) / cos2)
    let height = Math.max(20, (boxHeight * Math.cos(theta) - boxWidth * Math.sin(theta)) / cos2)
    if (width <= 20 || height <= 20 || Math.abs(angle) > 35) {
      width = boxWidth * 0.9
      height = boxHeight * 0.6
    }
    return { width, height, centerX, centerY }
  }
  let width = boxWidth * 1.1
  let height = boxHeight * 1.1
  if (bubble && !sharesBubble) {
    // Alone in its bubble, the text may take most of it, centred near where the original was.
    const [bx0, by0, bx1, by1] = bubble
    const bubbleWidth = bx1 - bx0
    const bubbleHeight = by1 - by0
    width = Math.min(Math.max(width, bubbleWidth * 0.66), bubbleWidth * 0.82)
    height = Math.min(Math.max(height, bubbleHeight * 0.66), bubbleHeight * 0.82)
    centerX = Math.min(
      Math.max(centerX, bx0 + width / 2 + bubbleWidth * 0.06),
      bx1 - width / 2 - bubbleWidth * 0.06,
    )
    centerY = Math.min(
      Math.max(centerY, by0 + height / 2 + bubbleHeight * 0.06),
      by1 - height / 2 - bubbleHeight * 0.06,
    )
  }
  return { width, height, centerX, centerY }
}

/** Lays a block's translation out; null for a block without one. */
export function typesetBlock(
  block: Pick<
    MangaBlock,
    "box" | "angle" | "vertical" | "lineCount" | "bubble" | "outline" | "text"
  >,
  options: { sharesBubble: boolean; columns: boolean; measure: MeasureText },
): TypesetLayout | null {
  const text = block.text?.trim()
  if (!text) return null
  const area = textArea(block.box, block.angle, block.bubble, options.sharesBubble)
  const [x0, y0, x1, y1] = block.box
  const lineCount = Math.max(1, block.lineCount)
  const sourceSize = block.angle
    ? (area.height / lineCount) * 0.82
    : ((block.vertical ? x1 - x0 : y1 - y0) / lineCount) * 0.82
  const maxSize = Math.max(12, Math.min(sourceSize * 1.25, area.width, area.height, MAX_FONT_PX))

  if (block.vertical && !block.angle && options.columns) {
    const { size, columns } = fitVertical(text, area.width, area.height, maxSize)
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
  const { size, lines } = fitHorizontal(text, area.width, area.height, maxSize, options.measure)
  return {
    mode: "horizontal",
    size,
    lines: lines.map((line) => [line]),
    centerX: area.centerX,
    centerY: area.centerY,
    width: Math.max(...lines.map((line) => options.measure(line, size))),
    height: lines.length * size * LINE_HEIGHT,
    angle: block.angle,
    strokeWidth: block.outline ? Math.max(2, Math.floor(size / 9)) : 0,
  }
}

/** Draws a laid-out block; the context's font family and colours are set by the caller. */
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
