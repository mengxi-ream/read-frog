import type { MangaCanvasDraw, MangaPageSource } from "@read-frog/api-contract"
import type { Browser } from "#imports"
import type { MangaImageInfo } from "@/utils/manga/image-info"
import type { MangaPictureSize, MangaSourceRequest } from "@/utils/manga/protocol"
import {
  MANGA_MAX_CANVAS_DRAWS,
  MANGA_MAX_CANVAS_SOURCES,
  MANGA_MAX_IMAGE_BYTES,
  MANGA_MAX_PIXELS,
  MANGA_MAX_SIDE_PX,
  mangaCanvasFingerprintInput,
  mangaPageCount,
} from "@read-frog/api-contract"
import { base64ToBytes, bytesToBase64 } from "@/utils/base64"
import { readMangaImageInfo } from "@/utils/manga/image-info"
import { fetchMangaImage, MangaImageFetchError } from "./fetch-image"

/** Smaller than this on its short side, a picture is no manga page: an icon, a banner. */
export const MANGA_MIN_SIDE_PX = 200
/** The contract tells it in its note on MANGA_IMAGE_REJECTED: the server paints no more. */
const MAX_CANVASES_PAINTED = 4

/** The page as a request names it: its fingerprint, the source to send, and what it counts as. */
export interface PreparedMangaPage {
  fingerprint: string
  page: MangaPageSource
  /** `mangaPageCount` of its size, for the token bucket; the server's `done` says for sure. */
  pages: number
}

/** A page that goes as one file. */
export type PreparedImage = PreparedMangaPage & { page: { kind: "image" } }

/** `isLayer`: see the `skipped` failure of utils/manga/protocol.ts. */
export class MangaSkippedPageError extends Error {
  constructor(
    reason: string,
    readonly isLayer: boolean,
  ) {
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

/**
 * A canvas of white paper: a JPEG has no transparency, and see-through would come out black.
 * `behind`: the colours to lay a picture on, from the top down.
 */
function paper(width: number, height: number, behind: readonly string[] = []) {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext("2d")
  if (!context) throw new MangaUnreadablePageError("No 2D context to draw the page on")
  for (const color of ["#ffffff", ...behind.toReversed()]) {
    context.fillStyle = color
    context.fillRect(0, 0, width, height)
  }
  return { canvas, context }
}

/**
 * The picture made to fit a request: within `MANGA_MAX_SIDE_PX` a side, `MANGA_MAX_PIXELS` in
 * all and `MANGA_MAX_IMAGE_BYTES` as a file, a JPEG. Its fingerprint is then of these bytes,
 * and another browser's encoder may make others: the readers of such a page may not share its
 * place in the cache. The boxes come back in its pixels, which the page scales to the picture.
 */
async function toJpeg(
  picture: ImageBitmap | OffscreenCanvas,
  behind?: readonly string[],
): Promise<Uint8Array<ArrayBuffer>> {
  let scale = Math.min(
    1,
    MANGA_MAX_SIDE_PX / Math.max(picture.width, picture.height),
    Math.sqrt(MANGA_MAX_PIXELS / (picture.width * picture.height)),
  )
  for (let attempt = 0; attempt < 6; attempt++) {
    const width = Math.max(1, Math.floor(picture.width * scale))
    const height = Math.max(1, Math.floor(picture.height * scale))
    const { canvas, context } = paper(width, height, behind)
    context.drawImage(picture, 0, 0, width, height)
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 })
    if (blob.size <= MANGA_MAX_IMAGE_BYTES) return new Uint8Array(await blob.arrayBuffer())
    scale *= Math.sqrt(MANGA_MAX_IMAGE_BYTES / blob.size) * 0.95
  }
  throw new MangaUnreadablePageError("The picture stays too large")
}

/** The picture at its own size on the colours behind it, as a PNG; null where that is too large. */
async function toPng(
  picture: ImageBitmap,
  behind: readonly string[],
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!isWithinLimits(picture)) return null
  const { canvas, context } = paper(picture.width, picture.height, behind)
  context.drawImage(picture, 0, 0)
  const blob = await canvas.convertToBlob({ type: "image/png" })
  return blob.size <= MANGA_MAX_IMAGE_BYTES ? new Uint8Array(await blob.arrayBuffer()) : null
}

/** Looked at in squares of this size, a large picture takes no memory of its own size again. */
const SQUARE_PX = 1024

/** Whether what is behind a picture shows through any of it. */
function hasSeeThroughPixels(picture: ImageBitmap): boolean {
  const context = new OffscreenCanvas(SQUARE_PX, SQUARE_PX).getContext("2d", {
    willReadFrequently: true,
  })
  if (!context) return false
  for (let top = 0; top < picture.height; top += SQUARE_PX) {
    for (let left = 0; left < picture.width; left += SQUARE_PX) {
      const width = Math.min(SQUARE_PX, picture.width - left)
      const height = Math.min(SQUARE_PX, picture.height - top)
      context.clearRect(0, 0, width, height)
      context.drawImage(picture, -left, -top)
      const { data } = context.getImageData(0, 0, width, height)
      for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha]! < 255) return true
    }
  }
  return false
}

function readInfo(bytes: Uint8Array<ArrayBuffer>): MangaImageInfo {
  const info = readMangaImageInfo(bytes)
  if (!info) throw new MangaUnreadablePageError("Not a picture the server reads")
  return info
}

export async function decode(bytes: Uint8Array<ArrayBuffer>): Promise<ImageBitmap> {
  return await createImageBitmap(new Blob([bytes], { type: readInfo(bytes).type }))
}

/** What a request for the picture in `bytes` carries. */
async function asImage(bytes: Uint8Array<ArrayBuffer>): Promise<PreparedImage> {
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

function checkSize({ width, height }: { width: number; height: number }) {
  if (Math.min(width, height) < MANGA_MIN_SIDE_PX) throw new MangaSkippedPageError("small", true)
}

const LOOKED_AT_PX = 64

/** Whether there is nothing to see in a picture: some readers lay such a one over each page. */
async function isInvisible(
  bytes: Uint8Array<ArrayBuffer>,
  { type, width, height }: MangaImageInfo,
): Promise<boolean> {
  // All one colour, its file is tiny for its size: hardly a page is decoded for this.
  if (type === "image/jpeg" || bytes.length > (width * height) / 20) return false
  try {
    const bitmap = await decode(bytes)
    const canvas = new OffscreenCanvas(LOOKED_AT_PX, LOOKED_AT_PX)
    const context = canvas.getContext("2d")!
    context.drawImage(bitmap, 0, 0, LOOKED_AT_PX, LOOKED_AT_PX)
    bitmap.close()
    const { data } = context.getImageData(0, 0, LOOKED_AT_PX, LOOKED_AT_PX)
    return data.every((value, index) => index % 4 !== 3 || value === 0)
  } catch {
    // The server tells what is wrong with it.
    return false
  }
}

function isWithinLimits({ width, height }: { width: number; height: number }) {
  return Math.max(width, height) <= MANGA_MAX_SIDE_PX && width * height <= MANGA_MAX_PIXELS
}

/**
 * Whether a file is another picture than the one the page shows, by its shape: a server may send
 * the same one in another size. An AVIF is let pass, which may only tell the size of its first
 * tile.
 */
function isAnother({ type, width, height }: MangaImageInfo, shown: MangaPictureSize): boolean {
  if (type === "image/avif" || !shown.width || !shown.height) return false
  return Math.abs((width * shown.height) / (height * shown.width) - 1) > 0.05
}

/** Checks a picture's file before it is sent. `fits`: it isn't too large to go as it is. */
async function checkImage(
  bytes: Uint8Array<ArrayBuffer>,
  shown: MangaPictureSize | undefined,
  mayBeNoPage: boolean,
): Promise<{ info: MangaImageInfo; fits: boolean }> {
  // What a lazy reader shows until the page's own picture comes.
  if (isSvg(bytes)) throw new MangaSkippedPageError("a placeholder", true)
  const info = readInfo(bytes)
  if (shown && isAnother(info, shown)) throw new MangaImageFetchError(200)
  if (info.animated) throw new MangaSkippedPageError("animated", false)
  if (mayBeNoPage) {
    checkSize(info)
    if (await isInvisible(bytes, info)) throw new MangaSkippedPageError("invisible", true)
  }
  return { info, fits: bytes.length <= MANGA_MAX_IMAGE_BYTES && isWithinLimits(info) }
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
  checkSize(source)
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
    draws.reduce((sum, { dw, dh }) => sum + dw * dh, 0) > MAX_CANVASES_PAINTED * width * height ||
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

/** The file of a picture in `tab`. */
async function readFile(
  source: Exclude<MangaSourceRequest, MangaCanvasSource>,
  signal: AbortSignal,
  tab?: Browser.tabs.Tab,
): Promise<Uint8Array<ArrayBuffer>> {
  return source.kind === "url"
    ? await fetchMangaImage(source, tab, signal)
    : base64ToBytes(source.base64)
}

/** Gets the picture of a page in `tab` and works out what a request for it carries. */
export async function prepareMangaPage(
  source: MangaSourceRequest,
  signal: AbortSignal,
  tab?: Browser.tabs.Tab,
): Promise<PreparedMangaPage> {
  if (source.kind === "canvas") return await prepareCanvas(source)
  const bytes = await readFile(source, signal, tab)
  const { fits } = await checkImage(bytes, source.shown, true)
  if (fits) return await asImage(bytes)
  const bitmap = await decode(bytes)
  try {
    return await asImage(await toJpeg(bitmap))
  } finally {
    bitmap.close()
  }
}

/**
 * The same for a picture the reader pointed at, which may be of any size. The server takes one with
 * see-through parts to lie on white: it goes laid on the colours it has `behind` it on its page.
 */
export async function preparePicture(
  source: Exclude<MangaSourceRequest, MangaCanvasSource>,
  behind: readonly string[],
  signal: AbortSignal,
  tab?: Browser.tabs.Tab,
): Promise<PreparedImage & { isSeeThrough: boolean }> {
  const bytes = await readFile(source, signal, tab)
  const { info, fits } = await checkImage(bytes, source.shown, false)
  const asItIs = async () => ({ ...(await asImage(bytes)), isSeeThrough: false })
  if (fits && info.type === "image/jpeg") return await asItIs()
  let bitmap: ImageBitmap
  try {
    bitmap = await decode(bytes)
  } catch (error) {
    // The server tells what is wrong with it.
    if (fits) return await asItIs()
    throw error
  }
  try {
    const isSeeThrough = info.type !== "image/jpeg" && hasSeeThroughPixels(bitmap)
    if (fits && !isSeeThrough) return await asItIs()
    const file = (isSeeThrough && (await toPng(bitmap, behind))) || (await toJpeg(bitmap, behind))
    return { ...(await asImage(file)), isSeeThrough }
  } finally {
    bitmap.close()
  }
}
