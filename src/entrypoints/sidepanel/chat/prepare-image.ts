import { CHAT_IMAGE_MAX_EDGE, CHAT_IMAGE_QUALITY } from "@/utils/chat/images"

/**
 * The image types every browser the extension runs in decodes. Others, such
 * as HEIC or SVG, are refused before they are read.
 */
const READABLE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
])

/** The largest file read: a phone's photo is a few megabytes. */
const MAX_FILE_BYTES = 20 * 1024 * 1024

/**
 * The most pixels an image is decoded at: 48-megapixel photos and 8K
 * screenshots fit. Decoding one takes four bytes a pixel, before it is made
 * smaller.
 */
const MAX_PIXELS = 50_000_000

/** An image as Chat keeps it and sends it: no larger than `CHAT_IMAGE_MAX_EDGE`, as WebP. */
export interface PreparedChatImage {
  data: Uint8Array<ArrayBuffer>
  mediaType: string
  width: number
  height: number
}

/** Why an image could not be prepared: what the user is told. */
export type ChatImageProblem = "tooLarge" | "unreadable"

export class ChatImageError extends Error {
  constructor(readonly problem: ChatImageProblem) {
    super(`The image could not be prepared: ${problem}`)
    this.name = "ChatImageError"
  }
}

/** The size an image of this size is kept at: as it is, or made smaller to fit `maxEdge`. */
export function fitWithin(
  width: number,
  height: number,
  maxEdge = CHAT_IMAGE_MAX_EDGE,
): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/**
 * The image's size, read without decoding it: an image is decoded only when
 * it is drawn, and this one never is.
 */
async function readSize(file: Blob): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new ChatImageError("unreadable"))
      image.src = url
    })
    return { width: image.naturalWidth, height: image.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function encode(canvas: OffscreenCanvas, type: string): Promise<Blob> {
  return await canvas.convertToBlob({ type, quality: CHAT_IMAGE_QUALITY })
}

/**
 * Makes an image the user attached into one Chat keeps and sends: no larger
 * than `CHAT_IMAGE_MAX_EDGE`, as WebP, without the file's metadata. Where a
 * browser cannot write WebP, it is written as JPEG on white.
 */
export async function prepareChatImage(file: Blob): Promise<PreparedChatImage> {
  if (!READABLE_TYPES.has(file.type)) throw new ChatImageError("unreadable")
  if (file.size > MAX_FILE_BYTES) throw new ChatImageError("tooLarge")

  const original = await readSize(file)
  if (original.width < 1 || original.height < 1) throw new ChatImageError("unreadable")
  if (original.width * original.height > MAX_PIXELS) throw new ChatImageError("tooLarge")

  const { width, height } = fitWithin(original.width, original.height)
  let bitmap: ImageBitmap
  try {
    // Decoded at the size it is kept at, where the browser can.
    bitmap = await createImageBitmap(file, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: "high",
    })
  } catch {
    throw new ChatImageError("unreadable")
  }

  try {
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext("2d")
    if (!context) throw new ChatImageError("unreadable")
    context.drawImage(bitmap, 0, 0, width, height)
    let blob = await encode(canvas, "image/webp")
    if (blob.type !== "image/webp") {
      // JPEG has no transparency: what was see-through is white, not black.
      context.globalCompositeOperation = "destination-over"
      context.fillStyle = "#fff"
      context.fillRect(0, 0, width, height)
      blob = await encode(canvas, "image/jpeg")
    }
    return {
      data: new Uint8Array(await blob.arrayBuffer()),
      mediaType: blob.type,
      width,
      height,
    }
  } finally {
    bitmap.close()
  }
}
