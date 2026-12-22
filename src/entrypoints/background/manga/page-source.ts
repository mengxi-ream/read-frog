import type { MangaCanvasDraw, MangaPageSource } from "@/utils/manga/contract"
import type { MangaImageInfo } from "@/utils/manga/image-info"
import type { MangaSourceRequest } from "@/utils/manga/protocol"
import { base64ToBytes, bytesToBase64 } from "@/utils/base64"
import {
  MANGA_MAX_CANVAS_DRAWS,
  MANGA_MAX_CANVAS_SOURCES,
  MANGA_MAX_IMAGE_BYTES,
  MANGA_MAX_PIXELS,
  MANGA_MAX_SIDE_PX,
  mangaCanvasFingerprintInput,
  mangaPageCount,
} from "@/utils/manga/contract"
import { readMangaImageInfo } from "@/utils/manga/image-info"
import { fetchMangaImage } from "./fetch-image"

/** Smaller than this on its short side, a picture is no manga page: an icon, a banner. */
export const MANGA_MIN_SIDE_PX = 200

/** The page as a request names it: its fingerprint, the source to send, and what it counts as. */
export interface PreparedMangaPage {
  fingerprint: string
  page: MangaPageSource
  /** `mangaPageCount` of its size, for the token bucket; the server's `done` says for sure. */
  pages: number
}

export class MangaSkippedPageError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = "MangaSkippedPageError"
  }
}

export class MangaUnreadablePageError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = "MangaUnreadablePageError"
  }
}

type MangaCanvasSource = Extract<MangaSourceRequest, { kind: "canvas" }>

async function sha256Hex(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** A canvas of white paper: a JPEG has no transparency, and see-through would come out black. */
function paper(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext("2d")
  if (!context) throw new MangaUnreadablePageError("No 2D context to draw the page on")
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, width, height)
  return { canvas, context }
}

/**
 * The picture made to fit a request: within `MANGA_MAX_SIDE_PX` a side, `MANGA_MAX_PIXELS` in
 * all and `MANGA_MAX_IMAGE_BYTES` as a file, a JPEG. Its fingerprint is then of these bytes,
 * and another reader's encoder may make others: such a page is cached for this reader only. The
 * boxes come back in its pixels, which the page scales to the picture.
 */
async function toJpeg(picture: ImageBitmap | OffscreenCanvas): Promise<Uint8Array<ArrayBuffer>> {
  let scale = Math.min(
    1,
    MANGA_MAX_SIDE_PX / Math.max(picture.width, picture.height),
    Math.sqrt(MANGA_MAX_PIXELS / (picture.width * picture.height)),
  )
  for (let attempt = 0; attempt < 6; attempt++) {
    const width = Math.max(1, Math.floor(picture.width * scale))
    const height = Math.max(1, Math.floor(picture.height * scale))
    const { canvas, context } = paper(width, height)
    context.drawImage(picture, 0, 0, width, height)
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 })
    if (blob.size <= MANGA_MAX_IMAGE_BYTES) return new Uint8Array(await blob.arrayBuffer())
    scale *= Math.sqrt(MANGA_MAX_IMAGE_BYTES / blob.size) * 0.95
  }
  throw new MangaUnreadablePageError("The picture stays too large")
}

function readInfo(bytes: Uint8Array<ArrayBuffer>): MangaImageInfo {
  const info = readMangaImageInfo(bytes)
  if (!info) throw new MangaUnreadablePageError("Not a picture the server reads")
  return info
}

async function decode(bytes: Uint8Array<ArrayBuffer>): Promise<ImageBitmap> {
  return await createImageBitmap(new Blob([bytes], { type: readInfo(bytes).type }))
}

/** What a request for the picture in `bytes` carries. */
async function asImage(bytes: Uint8Array<ArrayBuffer>): Promise<PreparedMangaPage> {
  const { width, height } = readInfo(bytes)
  return {
    fingerprint: await sha256Hex(bytes),
    page: { kind: "image", data: bytesToBase64(bytes) },
    pages: mangaPageCount(width, height),
  }
}

function isSvg(bytes: Uint8Array): boolean {
  const start = new TextDecoder().decode(bytes.subarray(0, 1024))
  // A comment ends at its first "-->": one free to run on would take for ever over many of them.
  return /^\s*(?:<\?xml[^>]*>\s*|<!--(?:(?!-->).)*-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/is.test(
    start,
  )
}

function checkSize(info: MangaImageInfo) {
  if (info.animated) throw new MangaSkippedPageError("animated")
  if (Math.min(info.width, info.height) < MANGA_MIN_SIDE_PX)
    throw new MangaSkippedPageError("small")
}

function isWithinLimits({ width, height }: { width: number; height: number }) {
  return Math.max(width, height) <= MANGA_MAX_SIDE_PX && width * height <= MANGA_MAX_PIXELS
}

async function prepareImage(bytes: Uint8Array<ArrayBuffer>): Promise<PreparedMangaPage> {
  // What a lazy reader shows until the page's own picture comes.
  if (isSvg(bytes)) throw new MangaSkippedPageError("a placeholder")
  const info = readInfo(bytes)
  checkSize(info)
  if (bytes.length <= MANGA_MAX_IMAGE_BYTES && isWithinLimits(info)) return await asImage(bytes)
  const bitmap = await decode(bytes)
  try {
    return await asImage(await toJpeg(bitmap))
  } finally {
    bitmap.close()
  }
}

function isWholeNumber(value: number) {
  return Number.isInteger(value) && value >= 0
}

/** Draws a canvas page as its site's reader did, from its files. */
async function assemble(
  { width, height, draws }: MangaCanvasSource,
  files: Uint8Array<ArrayBuffer>[],
): Promise<OffscreenCanvas> {
  const { canvas, context } = paper(width, height)
  const bitmaps = await Promise.all(files.map(decode))
  for (const { source, sx, sy, sw, sh, dx, dy, dw, dh } of draws) {
    context.drawImage(bitmaps[source]!, sx, sy, sw, sh, dx, dy, dw, dh)
  }
  for (const bitmap of bitmaps) bitmap.close()
  return canvas
}

async function prepareCanvas(source: MangaCanvasSource): Promise<PreparedMangaPage> {
  const { width, height, draws } = source
  if (source.sources.length === 0 || draws.length === 0 || !isWithinLimits(source)) {
    throw new MangaUnreadablePageError("A canvas page out of the contract's bounds")
  }
  if (Math.min(width, height) < MANGA_MIN_SIDE_PX) throw new MangaSkippedPageError("small")
  const files = source.sources.map(base64ToBytes)
  for (const draw of draws) {
    const values: Array<keyof MangaCanvasDraw> = [
      "source",
      "sx",
      "sy",
      "sw",
      "sh",
      "dx",
      "dy",
      "dw",
      "dh",
    ]
    if (!values.every((key) => isWholeNumber(draw[key])) || draw.source >= files.length) {
      throw new MangaUnreadablePageError("A canvas draw the contract can't carry")
    }
  }
  if (
    files.length > MANGA_MAX_CANVAS_SOURCES ||
    draws.length > MANGA_MAX_CANVAS_DRAWS ||
    files.reduce((sum, file) => sum + file.length, 0) > MANGA_MAX_IMAGE_BYTES ||
    !files.map(readInfo).every(isWithinLimits)
  ) {
    // More than a request carries: it goes as the picture it makes.
    return await asImage(await toJpeg(await assemble(source, files)))
  }
  const sourceHashes = await Promise.all(files.map(sha256Hex))
  const fingerprintInput = new TextEncoder().encode(
    mangaCanvasFingerprintInput(width, height, sourceHashes, draws),
  )
  return {
    fingerprint: await sha256Hex(fingerprintInput),
    page: { kind: "canvas", width, height, sources: source.sources, draws },
    pages: mangaPageCount(width, height),
  }
}

/** Gets a page's picture and works out what a request for it carries. */
export async function prepareMangaPage(
  source: MangaSourceRequest,
  signal: AbortSignal,
): Promise<PreparedMangaPage> {
  if (source.kind === "url") {
    return await prepareImage(await fetchMangaImage(source.url, source.referrer, signal))
  }
  if (source.kind === "bytes") return await prepareImage(base64ToBytes(source.base64))
  return await prepareCanvas(source)
}
