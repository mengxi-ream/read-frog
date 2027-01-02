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
/** Under a passage that isn't written, and clear of its letters, in the window's pixels. */
const UNDERLINE = { width: 1.5, gap: 2, dash: [4, 3], color: "#5b8def" }
/** How far around a passage a click still counts as on it, in the window's pixels. */
const REACH = 4

interface PreparedPatch {
  textId: number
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
  /** How each passage is set at the size the picture is shown at; null for one that isn't. */
  layouts: Map<number, TextLayout | null>
  scale: number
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
  const layouts = new Map<number, TextLayout | null>()
  return { kind: "standard", width, height, texts, patches, targetLanguage, layouts, scale: 0 }
}

export function releasePicture(prepared: PreparedPicture) {
  if (prepared.kind === "advanced") prepared.bitmap.close()
  else for (const { bitmap } of prepared.patches) bitmap.close()
}

const fontOf = (weight: number, size: number, targetLanguage: LanguageTag) =>
  `${weight} ${size}px ${mangaFontFamily(targetLanguage)}`

let measureContext: CanvasRenderingContext2D | null = null

/** Measures at one size, and keeps what it measured: a passage is tried at a dozen sizes. */
function measureIn(targetLanguage: LanguageTag) {
  const at = 100
  const widths = new Map<string, number>()
  measureContext ??= document.createElement("canvas").getContext("2d")
  const context = measureContext
  return (text: string, weight: number) => {
    const key = `${weight} ${text}`
    let width = widths.get(key)
    if (width === undefined) {
      if (!context) return text.length
      context.font = fontOf(weight, at, targetLanguage)
      width = context.measureText(text).width / at
      widths.set(key, width)
    }
    return width
  }
}

/** Sets the passages anew for a picture shown at `scale` of the window's pixels to its own. */
export function fitPicture(prepared: PreparedPicture, scale: number) {
  if (prepared.kind === "advanced" || !(scale > 0) || scale === prepared.scale) return
  const { texts, targetLanguage } = prepared
  prepared.scale = scale
  prepared.layouts = typesetTexts(texts, {
    scale,
    rtl: getLanguageDirection(targetLanguage) === "rtl",
    columns: writesInColumns(targetLanguage),
    measure: measureIn(targetLanguage),
  })
}

/**
 * Whether fewer than half of the passages have room: then none is written, as what is left
 * between them would tell nothing. Not known before `fitPicture`, which waits for a hidden picture
 * to show.
 */
export function isTooDense(prepared: PreparedPicture): boolean {
  if (prepared.kind === "advanced" || prepared.scale === 0) return false
  const written = [...prepared.layouts.values()].filter(Boolean).length
  return written * 2 < prepared.texts.length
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
  } else if (!isTooDense(prepared)) {
    drawTranslated(context, prepared, top, top + height)
  }
  context.restore()
}

function drawTranslated(
  context: CanvasRenderingContext2D,
  { texts, patches, layouts, targetLanguage, scale }: Translated,
  top: number,
  bottom: number,
) {
  for (const { textId, bitmap, x, y, width, height } of patches) {
    if (!layouts.get(textId) || y >= bottom || y + height <= top) continue
    context.drawImage(bitmap, x, y, width, height)
  }
  // A canvas otherwise goes by the direction of what it is in, here left to right.
  context.direction = getLanguageDirection(targetLanguage)
  context.textBaseline = "middle"
  context.lineJoin = "round"
  for (const text of texts) {
    const layout = layouts.get(text.id)
    const reach = Math.hypot(text.width + text.roomLeft + text.roomRight, text.height)
    if (text.cy - reach >= bottom || text.cy + reach <= top) continue
    context.save()
    context.translate(text.cx, text.cy)
    if (layout) {
      context.rotate((layout.angle * Math.PI) / 180)
      context.font = fontOf(text.weight, layout.size, targetLanguage)
      context.textAlign = layout.align
      context.fillStyle = text.color
      context.strokeStyle = text.background
      context.lineWidth = layout.size * OUTLINE
      for (const { text: run, x, y } of layout.runs) {
        if (text.outline) context.strokeText(run, x, y)
        context.fillText(run, x, y)
      }
    } else {
      context.rotate((text.angle * Math.PI) / 180)
      context.strokeStyle = UNDERLINE.color
      context.lineWidth = UNDERLINE.width / scale
      context.setLineDash(UNDERLINE.dash.map((length) => length / scale))
      const y = text.height / 2 + UNDERLINE.gap / scale
      context.beginPath()
      context.moveTo(-text.width / 2, y)
      context.lineTo(text.width / 2, y)
      context.stroke()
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
  const layout = layouts.get(text.id)
  // Columns that became lines on their side take no more room than they had.
  if (!layout || layout.angle !== angle) return box
  return {
    ...box,
    left: Math.min(box.left, layout.bounds.left),
    top: Math.min(box.top, layout.bounds.top),
    right: Math.max(box.right, layout.bounds.right),
    bottom: Math.max(box.bottom, layout.bounds.bottom),
  }
}

/** The passage at a point of the picture; the smallest of those that share it. */
export function passageAt(prepared: PreparedPicture, { x, y }: Point): ImageText | null {
  if (prepared.kind === "advanced" || isTooDense(prepared)) return null
  const reach = REACH / (prepared.scale || 1)
  let found: { text: ImageText; area: number } | null = null
  for (const text of prepared.texts) {
    const box = passageBox(prepared, text)
    const turn = (-box.angle * Math.PI) / 180
    const [dx, dy] = [x - box.cx, y - box.cy]
    const along = dx * Math.cos(turn) - dy * Math.sin(turn)
    const across = dx * Math.sin(turn) + dy * Math.cos(turn)
    if (along < box.left - reach || along > box.right + reach) continue
    if (across < box.top - reach || across > box.bottom + reach) continue
    const area = (box.right - box.left) * (box.bottom - box.top)
    if (!found || area < found.area) found = { text, area }
  }
  return found?.text ?? null
}
