import type { MangaBlock, MangaPatch } from "@read-frog/api-contract"
import type { LanguageTag } from "@read-frog/definitions"
import type { TypesetLayout } from "./typeset"
import type { MangaPageResult } from "@/utils/manga/protocol"
import { getLanguageDirection } from "@read-frog/definitions"
import { base64ToBytes } from "@/utils/base64"
import { drawTypesetBlock, readableFontSize, typesetBlock, writesInColumns } from "./typeset"

const SANS = `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`

/**
 * The fonts translations are set in: the system's own bold sans for each script, which every
 * reader's computer has, so the extension carries no font files. CJK pages get the platform's
 * CJK gothic in the reader's variant (simplified or traditional Chinese, Japanese, Korean
 * forms of the same characters differ); every other language a bold system sans.
 */
export function mangaFontFamily(targetLanguage: string): string {
  const tag = targetLanguage.toLowerCase()
  if (
    tag === "zh-hant" ||
    tag === "zh-tw" ||
    tag === "zh-hk" ||
    tag === "zh-mo" ||
    tag.startsWith("yue")
  ) {
    return `"PingFang TC", "Microsoft JhengHei", "Noto Sans CJK TC", "Source Han Sans TC", "Noto Sans TC", ${SANS}`
  }
  if (tag.startsWith("zh") || tag === "cmn") {
    return `"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "Noto Sans SC", ${SANS}`
  }
  if (tag === "ja" || tag.startsWith("ja-")) {
    return `"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo", "Noto Sans CJK JP", "Noto Sans JP", ${SANS}`
  }
  if (tag === "ko" || tag.startsWith("ko-")) {
    return `"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK KR", "Noto Sans KR", ${SANS}`
  }
  return SANS
}

function fontWeight(targetLanguage: string) {
  return /^(?:zh|ja|ko|yue|cmn)/i.test(targetLanguage) ? 600 : 700
}

interface PreparedPatch {
  x: number
  y: number
  width: number
  height: number
  bitmap: ImageBitmap
}

interface PreparedText {
  layout: TypesetLayout
  fill: string
  stroke: string
}

/** A page's translation, ready to draw at any size. */
export interface PreparedMangaPage {
  width: number
  height: number
  patches: PreparedPatch[]
  texts: PreparedText[]
  font: (size: number) => string
  /** The target language's: a canvas otherwise goes by what it is in, here left to right. */
  direction: "ltr" | "rtl"
}

let measureContext: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null

function getMeasureContext() {
  if (!measureContext) {
    measureContext =
      typeof OffscreenCanvas === "function"
        ? new OffscreenCanvas(1, 1).getContext("2d")
        : document.createElement("canvas").getContext("2d")
  }
  return measureContext!
}

/**
 * The patches to draw: those whose every block has a translation. An untranslated block keeps
 * its original lettering, and so does the rest of its patch.
 */
function drawnPatches(result: MangaPageResult): MangaPatch[] {
  const translated = new Set(
    result.blocks.filter((block) => block.text?.trim()).map((block) => block.id),
  )
  return result.patches.filter((patch) => patch.blockIds.every((id) => translated.has(id)))
}

/** Whether a page's translation changes anything on it: one without text has none. */
export function drawsAnything(result: MangaPageResult): boolean {
  return drawnPatches(result).length > 0
}

/**
 * Decodes the patches and lays the text out: a block's translation goes only over lettering a
 * drawn patch erased.
 */
export async function prepareMangaPage(
  result: MangaPageResult,
  targetLanguage: LanguageTag,
): Promise<PreparedMangaPage> {
  const family = mangaFontFamily(targetLanguage)
  const weight = fontWeight(targetLanguage)
  const font = (size: number) => `${weight} ${size}px ${family}`
  const drawn = drawnPatches(result)
  const erased = new Set(drawn.flatMap((patch) => patch.blockIds))

  const patches = await Promise.all(
    drawn.map(async (patch) => ({
      x: patch.x,
      y: patch.y,
      width: patch.width,
      height: patch.height,
      bitmap: await createImageBitmap(
        new Blob([base64ToBytes(patch.data)], { type: patch.mediaType }),
      ),
    })),
  )

  const context = getMeasureContext()
  const measure = (text: string, size: number) => {
    context.font = font(size)
    return context.measureText(text).width
  }
  const bubbleOf = (block: MangaBlock) => block.bubble?.join(",")
  const columns = writesInColumns(targetLanguage)
  const texts: PreparedText[] = []
  for (const block of result.blocks) {
    if (!erased.has(block.id)) continue
    const layout = typesetBlock(block, {
      others: result.blocks
        .filter((other) => other !== block && block.bubble && bubbleOf(other) === bubbleOf(block))
        .map((other) => other.box),
      columns,
      readableSize: readableFontSize(result.width, result.height),
      measure,
    })
    if (!layout) continue
    const dark = block.textColor === "white"
    texts.push({ layout, fill: dark ? "#ffffff" : "#141414", stroke: dark ? "#141414" : "#ffffff" })
  }
  return {
    width: result.width,
    height: result.height,
    patches,
    texts,
    font,
    direction: getLanguageDirection(targetLanguage),
  }
}

export function releaseMangaPage(page: PreparedMangaPage) {
  for (const patch of page.patches) patch.bitmap.close()
}

/**
 * Draws the part of the page from `top` to `top + height` (in the page's pixels) onto a canvas
 * `scaleX` × `scaleY` device pixels to one page pixel.
 */
export function drawMangaPageBand(
  context: CanvasRenderingContext2D,
  page: PreparedMangaPage,
  scaleX: number,
  scaleY: number,
  top: number,
  height: number,
) {
  context.save()
  context.direction = page.direction
  context.clearRect(0, 0, context.canvas.width, context.canvas.height)
  context.scale(scaleX, scaleY)
  context.translate(0, -top)
  const bottom = top + height
  for (const patch of page.patches) {
    if (patch.y >= bottom || patch.y + patch.height <= top) continue
    context.drawImage(patch.bitmap, patch.x, patch.y, patch.width, patch.height)
  }
  for (const text of page.texts) {
    const reach = Math.hypot(text.layout.width, text.layout.height) / 2 + text.layout.strokeWidth
    if (text.layout.centerY - reach >= bottom || text.layout.centerY + reach <= top) continue
    drawTypesetBlock(context, text.layout, page.font, text.fill, text.stroke)
  }
  context.restore()
}
