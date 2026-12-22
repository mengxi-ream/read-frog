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

async function sha256Hex(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/**
 * The picture made small enough for a request: within `MANGA_MAX_SIDE_PX` a side,
 * `MANGA_MAX_PIXELS` in all and `MANGA_MAX_IMAGE_BYTES` as a file, a JPEG. Its fingerprint is
 * then of these bytes, and another reader's encoder may make others: such a page is cached for
 * this reader only. The boxes come back in its pixels, which the page scales to the picture.
 */
async function shrink(
  bytes: Uint8Array<ArrayBuffer>,
  info: MangaImageInfo,
): Promise<Uint8Array<ArrayBuffer>> {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: info.type }))
  try {
    let scale = Math.min(
      1,
      MANGA_MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height),
      Math.sqrt(MANGA_MAX_PIXELS / (bitmap.width * bitmap.height)),
    )
    for (let attempt = 0; attempt < 6; attempt++) {
      const width = Math.max(1, Math.floor(bitmap.width * scale))
      const height = Math.max(1, Math.floor(bitmap.height * scale))
      const canvas = new OffscreenCanvas(width, height)
      const context = canvas.getContext("2d")
      if (!context) throw new MangaUnreadablePageError("No 2D context to shrink the picture")
      // A JPEG has no transparency: what is see-through would come out black, as the lettering is.
      context.fillStyle = "#ffffff"
      context.fillRect(0, 0, width, height)
      context.drawImage(bitmap, 0, 0, width, height)
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 })
      if (blob.size <= MANGA_MAX_IMAGE_BYTES) return new Uint8Array(await blob.arrayBuffer())
      scale *= Math.sqrt(MANGA_MAX_IMAGE_BYTES / blob.size) * 0.95
    }
    throw new MangaUnreadablePageError("The picture stays too large")
  } finally {
    bitmap.close()
  }
}

function checkSize(info: MangaImageInfo) {
  if (info.animated) throw new MangaSkippedPageError("animated")
  if (Math.min(info.width, info.height) < MANGA_MIN_SIDE_PX)
    throw new MangaSkippedPageError("small")
}

async function prepareImage(bytes: Uint8Array<ArrayBuffer>): Promise<PreparedMangaPage> {
  const info = readMangaImageInfo(bytes)
  if (!info) throw new MangaUnreadablePageError("Not a picture the server reads")
  checkSize(info)
  const fits =
    bytes.length <= MANGA_MAX_IMAGE_BYTES &&
    Math.max(info.width, info.height) <= MANGA_MAX_SIDE_PX &&
    info.width * info.height <= MANGA_MAX_PIXELS
  const sent = fits ? bytes : await shrink(bytes, info)
  const sentInfo = fits ? info : (readMangaImageInfo(sent) ?? info)
  return {
    fingerprint: await sha256Hex(sent),
    page: { kind: "image", data: bytesToBase64(sent) },
    pages: mangaPageCount(sentInfo.width, sentInfo.height),
  }
}

function isWholeNumber(value: number) {
  return Number.isInteger(value) && value >= 0
}

async function prepareCanvas(
  source: Extract<MangaSourceRequest, { kind: "canvas" }>,
): Promise<PreparedMangaPage> {
  const { width, height, draws } = source
  if (
    source.sources.length === 0 ||
    source.sources.length > MANGA_MAX_CANVAS_SOURCES ||
    draws.length === 0 ||
    draws.length > MANGA_MAX_CANVAS_DRAWS ||
    Math.max(width, height) > MANGA_MAX_SIDE_PX ||
    width * height > MANGA_MAX_PIXELS
  ) {
    throw new MangaUnreadablePageError("A canvas page out of the contract's bounds")
  }
  if (Math.min(width, height) < MANGA_MIN_SIDE_PX) throw new MangaSkippedPageError("small")
  const files = source.sources.map(base64ToBytes)
  if (files.reduce((sum, file) => sum + file.length, 0) > MANGA_MAX_IMAGE_BYTES) {
    throw new MangaUnreadablePageError("A canvas page's files are too large")
  }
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
