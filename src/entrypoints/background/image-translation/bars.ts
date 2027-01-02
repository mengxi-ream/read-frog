import type { ImageText } from "@read-frog/api-contract"
import type {
  ImageTranslationResult,
  PassageBar,
  PictureText,
} from "@/utils/image-translation/protocol"
import { base64ToBytes } from "@/utils/base64"

/** A passage's box is looked at in squares, so many to the height of a line. */
const SQUARES_A_LINE = 6
/** WCAG's least contrast for large letters, */
const LEAST_CONTRAST = 3
/** or this part of what the letters have on their own ground, where that is less. */
const LEAST_PART = 0.6
/** What is thinner, in squares, is a rule, a dash or a letter that stayed: letters show over it. */
const THINNEST_BAR = 3

type Translated = Extract<ImageTranslationResult, { type: "translated" }>

/** WCAG's relative luminance of a colour in red, green and blue. */
function luminance(channels: readonly number[]): number {
  const [red, green, blue] = channels.map((value) => {
    const part = value / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!
}

const luminanceOf = (color: string) =>
  luminance([1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16)))

const contrast = (one: number, other: number) =>
  (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05)

/** Where `isIn` holds at least `THINNEST_BAR` times in a row, of `count`: from the first to past the last. */
function runsOf(count: number, isIn: (at: number) => boolean): [from: number, to: number][] {
  const runs: [number, number][] = []
  let from = 0
  for (let at = 0; at <= count; at++) {
    if (at < count && isIn(at)) continue
    if (at - from >= THINNEST_BAR) runs.push([from, at])
    from = at + 1
  }
  return runs
}

/** The pixels of a passage's box, a square of it in each: the picture with its original erased. */
async function squaresOf(
  text: ImageText,
  { width, height, patches }: Translated,
  picture: ImageBitmap,
  square: number,
): Promise<ImageData> {
  const columns = Math.ceil(text.width / square)
  const rows = Math.ceil(text.height / square)
  const context = new OffscreenCanvas(columns, rows).getContext("2d", { willReadFrequently: true })!
  context.imageSmoothingQuality = "high"
  context.fillStyle = text.background
  context.fillRect(0, 0, columns, rows)
  context.scale(1 / square, 1 / square)
  context.translate(text.width / 2, text.height / 2)
  context.rotate((-text.angle * Math.PI) / 180)
  context.translate(-text.cx, -text.cy)
  context.drawImage(picture, 0, 0, width, height)
  for (const patch of patches) {
    if (patch.textId !== text.id) continue
    const file = new Blob([base64ToBytes(patch.data)], { type: patch.mediaType })
    const erased = await createImageBitmap(file)
    context.drawImage(erased, patch.x, patch.y, patch.width, patch.height)
    erased.close()
  }
  return context.getImageData(0, 0, columns, rows)
}

function barsIn(
  { width: columns, height: rows, data }: ImageData,
  text: ImageText,
  square: number,
): PassageBar[] {
  const letters = luminanceOf(text.color)
  const onGround = contrast(letters, luminanceOf(text.background))
  const least = Math.min(LEAST_CONTRAST, onGround * LEAST_PART)
  const hides = Array.from({ length: columns * rows }, (_, at) => {
    const color = [data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!]
    return contrast(letters, luminance(color)) < least
  })
  const isBar = Array.from({ length: columns * rows }, () => false)
  for (let column = 0; column < columns; column++) {
    for (const [from, to] of runsOf(rows, (row) => hides[row * columns + column]!)) {
      for (let row = from; row < to; row++) isBar[row * columns + column] = true
    }
  }
  return Array.from({ length: rows }, (_, row) =>
    runsOf(columns, (column) => isBar[row * columns + column]!).map(([from, to]) => ({
      left: from * square - text.width / 2,
      right: to * square - text.width / 2,
      top: row * square - text.height / 2,
      bottom: (row + 1) * square - text.height / 2,
    })),
  ).flat()
}

/**
 * Adds to each passage the places in its box where its letters wouldn't show: in a document with
 * parts blacked out, lines begin after a bar, end at one and go on past one, and the box that holds
 * them all holds the bars too. A passage of one line has none in its box. On a ground that isn't
 * even letters have an outline to be read by, and there is no telling a bar from the picture.
 */
export async function withBars(
  result: ImageTranslationResult,
  decodePicture: () => Promise<ImageBitmap>,
): Promise<ImageTranslationResult> {
  if (result.type !== "translated") return result
  const mayHaveBars = (text: ImageText) => text.lineCount > 1 && !text.vertical && !text.outline
  if (!result.texts.some(mayHaveBars)) return result
  const picture = await decodePicture()
  try {
    const texts: PictureText[] = []
    for (const text of result.texts) {
      if (mayHaveBars(text)) {
        const square = text.lineHeight / SQUARES_A_LINE
        const squares = await squaresOf(text, result, picture, square)
        texts.push({ ...text, bars: barsIn(squares, text, square) })
      } else {
        texts.push(text)
      }
    }
    return { ...result, texts }
  } finally {
    picture.close()
  }
}
