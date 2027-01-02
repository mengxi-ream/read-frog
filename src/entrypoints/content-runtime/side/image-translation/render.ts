import type { ImageText } from "@read-frog/api-contract"
import type { LanguageTag } from "@read-frog/definitions"
import type { TextLayout } from "./typeset"
import type { Point } from "@/types/dom"
import type { ImageTranslationResult } from "@/utils/image-translation/protocol"
import { getLanguageDirection } from "@read-frog/definitions"
import { base64ToBytes } from "@/utils/base64"
import { mangaFontFamily } from "../manga/render"
import { writesInColumns } from "../manga/typeset"
import { typesetTexts } from "./typeset"

/** The outline of a text whose background isn't even, as a part of its size. */
const OUTLINE = 0.12
/** How far around a passage a click still counts as on it, in the window's pixels. */
const REACH = 4
/**
 * The font size text is measured at, and drawn at too, scaled down to its own: macOS's system font
 * sets small letters further apart, and a line drawn at its own size would leave its room.
 */
const FONT_PX = 100

interface PreparedPatch {
  x: number
  y: number
  width: number
  height: number
  bitmap: ImageBitmap
}

interface Redrawn {
  kind: "advanced"
  width: number
  height: number
  bitmap: ImageBitmap
}

interface Translated {
  kind: "standard"
  width: number
  height: number
  texts: ImageText[]
  patches: PreparedPatch[]
  targetLanguage: LanguageTag
  /** How each passage is set, by its id. */
  layouts: Map<number, TextLayout>
}

/** A picture's translation, ready to draw at any size. */
export type PreparedPicture = Redrawn | Translated

function decode({ data, mediaType }: { data: string; mediaType: string }): Promise<ImageBitmap> {
  return createImageBitmap(new Blob([base64ToBytes(data)], { type: mediaType }))
}

export async function preparePicture(
  result: ImageTranslationResult,
  targetLanguage: LanguageTag,
): Promise<PreparedPicture> {
  const { width, height } = result
  if (result.type === "redrawn") {
    return { kind: "advanced", width, height, bitmap: await decode(result) }
  }
  const patches = await Promise.all(
    result.patches.map(async (patch) => ({ ...patch, bitmap: await decode(patch) })),
  )
  const { texts } = result
  const layouts = typesetTexts(texts, {
    rtl: getLanguageDirection(targetLanguage) === "rtl",
    columns: writesInColumns(targetLanguage),
    measure: measureIn(targetLanguage),
  })
  return { kind: "standard", width, height, texts, patches, targetLanguage, layouts }
}

export function releasePicture(prepared: PreparedPicture) {
  if (prepared.kind === "advanced") prepared.bitmap.close()
  else for (const { bitmap } of prepared.patches) bitmap.close()
}

const fontOf = (weight: number, targetLanguage: LanguageTag) =>
  `${weight} ${FONT_PX}px ${mangaFontFamily(targetLanguage)}`

let measureContext: CanvasRenderingContext2D | null = null

/** Measures at one size, and keeps what it measured: a passage is tried at dozens of sizes. */
function measureIn(targetLanguage: LanguageTag) {
  const widths = new Map<string, number>()
  measureContext ??= document.createElement("canvas").getContext("2d")
  const context = measureContext
  return (text: string, weight: number) => {
    const key = `${weight} ${text}`
    let width = widths.get(key)
    if (width === undefined) {
      if (!context) return text.length
      context.font = fontOf(weight, targetLanguage)
      width = context.measureText(text).width / FONT_PX
      widths.set(key, width)
    }
    return width
  }
}

/** Draws the part of a picture's translation from `top` to `top + height`, in its own pixels. */
export function drawPictureBand(
  context: CanvasRenderingContext2D,
  prepared: PreparedPicture,
  scaleX: number,
  scaleY: number,
  top: number,
  height: number,
) {
  context.save()
  context.clearRect(0, 0, context.canvas.width, context.canvas.height)
  context.scale(scaleX, scaleY)
  context.translate(0, -top)
  context.imageSmoothingQuality = "high"
  if (prepared.kind === "advanced") {
    context.drawImage(prepared.bitmap, 0, 0, prepared.width, prepared.height)
  } else {
    drawTranslated(context, prepared, top, top + height)
  }
  context.restore()
}

function drawTranslated(
  context: CanvasRenderingContext2D,
  { texts, patches, layouts, targetLanguage }: Translated,
  top: number,
  bottom: number,
) {
  for (const { bitmap, x, y, width, height } of patches) {
    if (y >= bottom || y + height <= top) continue
    context.drawImage(bitmap, x, y, width, height)
  }
  // A canvas otherwise goes by the direction of what it is in, here left to right.
  context.direction = getLanguageDirection(targetLanguage)
  context.textBaseline = "middle"
  context.lineJoin = "round"
  for (const text of texts) {
    const layout = layouts.get(text.id)!
    const reach = Math.hypot(text.width + text.roomLeft + text.roomRight, text.height)
    if (text.cy - reach >= bottom || text.cy + reach <= top) continue
    context.save()
    context.translate(text.cx, text.cy)
    context.rotate((layout.angle * Math.PI) / 180)
    const scale = layout.size / FONT_PX
    context.scale(scale, scale)
    context.font = fontOf(text.weight, targetLanguage)
    context.textAlign = layout.align
    context.fillStyle = text.color
    context.strokeStyle = text.background
    context.lineWidth = FONT_PX * OUTLINE
    for (const { text: run, x, y } of layout.runs) {
      if (text.outline) context.strokeText(run, x / scale, y / scale)
      context.fillText(run, x / scale, y / scale)
    }
    context.restore()
  }
}

/** What a passage takes in the picture, original and translation, before it is turned. */
export interface PassageBox {
  cx: number
  cy: number
  angle: number
  left: number
  top: number
  right: number
  bottom: number
}

/** Where a passage is, for a frame around it. */
export function passageBox({ layouts }: Translated, text: ImageText): PassageBox {
  const { cx, cy, angle } = text
  const [right, bottom] = [text.width / 2, text.height / 2]
  const box = { cx, cy, angle, left: -right, top: -bottom, right, bottom }
  const layout = layouts.get(text.id)!
  // Columns that became lines on their side take no more room than they had.
  if (layout.angle !== angle) return box
  return {
    ...box,
    left: Math.min(box.left, layout.bounds.left),
    top: Math.min(box.top, layout.bounds.top),
    right: Math.max(box.right, layout.bounds.right),
    bottom: Math.max(box.bottom, layout.bounds.bottom),
  }
}

/**
 * The passage at a point of the picture: the smallest of those the point is in, or else the nearest
 * within reach. One of the picture's pixels is shown at `scale` of the window's.
 */
export function passageAt(
  prepared: PreparedPicture,
  { x, y }: Point,
  scale: number,
): ImageText | null {
  if (prepared.kind === "advanced") return null
  const reach = REACH / scale
  let found: { text: ImageText; away: number; area: number } | null = null
  for (const text of prepared.texts) {
    const box = passageBox(prepared, text)
    const turn = (-box.angle * Math.PI) / 180
    const [dx, dy] = [x - box.cx, y - box.cy]
    const along = dx * Math.cos(turn) - dy * Math.sin(turn)
    const across = dx * Math.sin(turn) + dy * Math.cos(turn)
    const pastEnds = Math.max(box.left - along, along - box.right)
    const pastSides = Math.max(box.top - across, across - box.bottom)
    const away = Math.max(0, pastEnds, pastSides)
    if (away > reach) continue
    const area = (box.right - box.left) * (box.bottom - box.top)
    if (found && (away > found.away || (away === found.away && area >= found.area))) continue
    found = { text, away, area }
  }
  return found?.text ?? null
}
