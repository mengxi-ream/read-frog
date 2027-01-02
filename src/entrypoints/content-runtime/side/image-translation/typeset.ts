import type { ImageText } from "@read-frog/api-contract"
import type { PassageBar, PictureText } from "@/utils/image-translation/protocol"
import { columnCells, lineTokens } from "../manga/typeset"

// Sets each passage's translation where its original stood, from what the server says of it: its
// box, angle, alignment and the height of its lines. The numbers are those the tests of picture
// translation were judged with.

const SIZE_OF_LINE = 0.9
const LINE_STEP = 1.22
const COLUMN_CELL_STEP = 1.06
const COLUMN_STEP = 1.2
/** Original lines whose heights differ by less than this part are of one size. */
const SAME_SIZE = 0.18
/** A label stays on one line down to this part of its original's size. */
const SMALLEST_LABEL = 0.62
/** How far above and below the middle of a line its letters reach, in their size. */
const HALF_LETTER = 0.4
/** What is left free beside a bar, in the letters' size: about a space. */
const BAR_GAP = 0.25
/** Shorter than this, in the letters' size, what bars leave of a line is no place to write in. */
const SHORTEST_STRETCH = 2
/** Around bars a passage is set no smaller than this part of its original's size. */
const SMALLEST_AROUND_BARS = 0.3

/** The width of a text set at 1 px. */
export type MeasureText = (text: string, weight: number) => number

export interface TextRun {
  text: string
  /** From the passage's middle, before it is turned; `y` is the middle of the line. */
  x: number
  y: number
}

export interface TextLayout {
  /** The font's size, in the picture's pixels. */
  size: number
  align: "left" | "center" | "right"
  runs: TextRun[]
  /** Degrees, clockwise. */
  angle: number
  /** What the lettering takes, from the passage's middle and before it is turned. */
  bounds: { left: number; top: number; right: number; bottom: number }
}

/** A passage in lines: how `ImageText` has it, with columns that become lines turned around. */
type Lines = Pick<
  ImageText,
  "width" | "height" | "angle" | "lineCount" | "align" | "roomLeft" | "roomRight" | "weight"
> & { lineHeight: number; text: string }

export interface TypesetOptions {
  rtl: boolean
  /** Whether what was set in columns stays in columns. */
  columns: boolean
  measure: MeasureText
}

/**
 * The line heights to set labels by: those of nearly the same height take the one in their
 * middle, as the boxes they were found in differ by a pixel or two.
 */
function lineHeights(texts: readonly ImageText[]): Map<number, number> {
  const labels = texts.filter((text) => text.lineCount === 1 && !text.vertical)
  return new Map(
    texts.map((text) => {
      if (!labels.includes(text)) return [text.id, text.lineHeight]
      const alike = labels
        .map(({ lineHeight }) => lineHeight)
        .filter((height) => Math.abs(height - text.lineHeight) < text.lineHeight * SAME_SIZE)
        .sort((a, b) => a - b)
      return [text.id, alike[alike.length >> 1]!]
    }),
  )
}

/** Fills lines without cutting a word: one too wide for a line stands alone on it. */
function wrap(tokens: string[], width: number, widthOf: (text: string) => number): string[] {
  const lines: string[] = []
  let line = ""
  for (const token of tokens) {
    if (line && widthOf((line + token).trimEnd()) > width) {
      lines.push(line.trimEnd())
      line = token.trimStart()
    } else {
      line += token
    }
  }
  if (line.trim()) lines.push(line.trimEnd())
  return lines
}

function setInLines(passage: Lines, { rtl, measure }: TypesetOptions): TextLayout {
  const { width, height, lineCount, lineHeight, roomLeft, roomRight, weight, text } = passage
  const align = passage.align === "center" ? "center" : rtl ? "right" : passage.align
  const past =
    align === "left" ? roomRight : align === "right" ? roomLeft : 2 * Math.min(roomLeft, roomRight)
  const isLabel = lineCount === 1
  const available = isLabel ? width + past : width * 1.03
  const largest = lineHeight * SIZE_OF_LINE
  const tokens = lineTokens(text)
  // No text is too long for this to end: small enough, all of it is on one line.
  for (let size = largest; ; size *= 0.95) {
    const widthOf = (part: string) => measure(part, weight) * size
    const whole = isLabel && size > largest * SMALLEST_LABEL
    const lines = whole ? [text] : wrap(tokens, available, widthOf)
    const longest = Math.max(...lines.map(widthOf))
    if (longest > available) continue
    if (lines.length * size * LINE_STEP > Math.max(height * 1.06, size * 1.25)) continue
    const step =
      lineCount > 1 && lines.length > 1
        ? Math.min(height / lines.length, size * 1.55, Math.max(size * 1.25, height / lineCount))
        : size * 1.25
    // A paragraph that takes fewer lines than its original begins where that did.
    const isFlush = align === (rtl ? "right" : "left")
    const fromTop = isFlush && lineCount > 1 && lines.length < lineCount
    const top = fromTop ? -height / 2 : (-lines.length * step) / 2
    const x = align === "left" ? -width / 2 : align === "right" ? width / 2 : 0
    const left = align === "left" ? x : align === "right" ? x - longest : -longest / 2
    return {
      size,
      align,
      runs: lines.map((line, index) => ({ text: line, x, y: top + (index + 0.5) * step })),
      angle: passage.angle,
      bounds: { left, right: left + longest, top, bottom: top + lines.length * step },
    }
  }
}

const barsAt = (bars: readonly PassageBar[], y: number, size: number) =>
  bars.filter(({ top, bottom }) => top < y + HALF_LETTER * size && bottom > y - HALF_LETTER * size)

function isOnBar(
  { runs, size, align }: TextLayout,
  { bars, weight }: { bars: readonly PassageBar[]; weight: number },
  measure: MeasureText,
): boolean {
  return runs.some(({ text, x, y }) => {
    const width = measure(text, weight) * size
    const left = align === "left" ? x : align === "right" ? x - width : x - width / 2
    return barsAt(bars, y, size).some((bar) => bar.left < left + width && bar.right > left)
  })
}

/** What bars leave of a line at `y`, from the left. */
function stretchesAt(y: number, size: number, width: number, bars: readonly PassageBar[]) {
  const stretches: { left: number; right: number }[] = []
  let left = -width / 2
  for (const bar of barsAt(bars, y, size).sort((a, b) => a.left - b.left)) {
    stretches.push({ left, right: bar.left - BAR_GAP * size })
    left = Math.max(left, bar.right + BAR_GAP * size)
  }
  stretches.push({ left, right: width / 2 })
  return stretches.filter((stretch) => stretch.right - stretch.left >= SHORTEST_STRETCH * size)
}

/**
 * Sets a passage as its original was set around the bars in its box: a line begins after one, ends
 * at one and goes on past one. Null where they leave it no room.
 */
function setAroundBars(
  passage: Lines & { bars: readonly PassageBar[] },
  { rtl, measure }: TypesetOptions,
): TextLayout | null {
  const { width, height, lineCount, lineHeight, weight, angle, text, bars } = passage
  // Lines that begin after a bar pass for lines lined up at their other end.
  const align = passage.align === "center" ? "center" : rtl ? "right" : "left"
  const tokens = lineTokens(text)

  const fill = (size: number, count: number): TextRun[] | null => {
    const runs: TextRun[] = []
    let next = 0
    for (let line = 0; line < count; line++) {
      const y = ((line + 0.5) / count - 0.5) * height
      const stretches = stretchesAt(y, size, width, bars)
      for (const { left, right } of rtl ? stretches.reverse() : stretches) {
        let run = ""
        for (; next < tokens.length; next++) {
          const longer = (run + tokens[next]!).trimStart()
          if (measure(longer.trimEnd(), weight) * size > right - left) break
          run = longer
        }
        const x = align === "left" ? left : align === "right" ? right : (left + right) / 2
        if (run) runs.push({ text: run.trimEnd(), x, y })
      }
    }
    return next === tokens.length ? runs : null
  }

  const largest = lineHeight * SIZE_OF_LINE
  for (let size = largest; size > largest * SMALLEST_AROUND_BARS; size *= 0.95) {
    // A line that a bar parts in two counts as two in `lineCount`.
    const most = Math.max(1, Math.floor((height * 1.06) / (size * LINE_STEP)))
    for (let count = Math.min(lineCount, most); count <= most; count++) {
      const runs = fill(size, count)
      if (!runs) continue
      const [right, bottom] = [width / 2, height / 2]
      return { size, align, runs, angle, bounds: { left: -right, top: -bottom, right, bottom } }
    }
  }
  return null
}

function setInColumns(
  { width, height, lineCount, angle }: ImageText,
  lineHeight: number,
  text: string,
): TextLayout {
  const cells = columnCells(text)
  const largest = Math.min((width * 0.85) / lineCount, lineHeight * SIZE_OF_LINE)
  for (let size = largest; ; size *= 0.94) {
    const perColumn = Math.floor(height / (size * COLUMN_CELL_STEP))
    if (perColumn < 1) continue
    const count = Math.ceil(cells.length / perColumn)
    const across = count * size * COLUMN_STEP
    if (across > width * 1.05) continue
    return {
      size,
      align: "center",
      runs: cells.map((cell, index) => ({
        text: cell,
        x: across / 2 - (Math.floor(index / perColumn) + 0.5) * size * COLUMN_STEP,
        y: -height / 2 + ((index % perColumn) + 0.5) * size * COLUMN_CELL_STEP,
      })),
      angle,
      bounds: { left: -across / 2, right: across / 2, top: -height / 2, bottom: height / 2 },
    }
  }
}

/**
 * A passage set in columns, for a language that isn't: one or two columns, tall and narrow, are
 * read turned on their side; a block of them has room for lines.
 */
function columnsAsLines(text: ImageText): Lines {
  const noRoom = { roomLeft: 0, roomRight: 0, align: "center" as const }
  if (text.width * 2 > text.height) {
    const lineCount = Math.max(1, Math.round(text.height / text.lineHeight))
    return { ...text, ...noRoom, lineCount }
  }
  return { ...text, ...noRoom, width: text.height, height: text.width, angle: text.angle + 90 }
}

/**
 * Lays every passage out: at its original's size, or where it has no room for that, at the largest
 * size it has room for. What comes out too small to read is read by a click on it, in the list, or
 * with the page zoomed in.
 */
export function typesetTexts(
  texts: readonly PictureText[],
  options: TypesetOptions,
): Map<number, TextLayout> {
  const heights = lineHeights(texts)
  return new Map(
    texts.map((passage) => {
      const lineHeight = heights.get(passage.id)!
      const text = passage.text.replaceAll(/\s+/g, " ").trim()
      if (passage.vertical && options.columns) {
        return [passage.id, setInColumns(passage, lineHeight, text)]
      }
      const { bars = [] } = passage
      const lines = {
        ...(passage.vertical ? columnsAsLines(passage) : passage),
        lineHeight,
        text,
        bars,
      }
      const layout = setInLines(lines, options)
      const around = isOnBar(layout, lines, options.measure) && setAroundBars(lines, options)
      return [passage.id, around || layout]
    }),
  )
}
