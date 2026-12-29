/**
 * The images a user sends in Chat: how large they are kept, what they weigh in
 * a step, and the lines that stand in for one a step does not send.
 */
import { base64ToBytes } from "@/utils/base64"

/**
 * The longest side an image is kept at, in pixels. A model counts an image by
 * its pixels, not its bytes: a Retina screenshot sent as it is costs GPT-6 Luna
 * 3.4 times what it costs at this size, where a page's text is still about the
 * size it was on screen. Claude's older models scaled every image down to it.
 */
export const CHAT_IMAGE_MAX_EDGE = 1568

/**
 * The quality images are kept at, as WebP. Measured on screenshots and photos
 * at `CHAT_IMAGE_MAX_EDGE`: 115 to 437 KB, and 1.8 MB for noise no encoder can
 * make smaller.
 */
export const CHAT_IMAGE_QUALITY = 0.85

/**
 * The most bytes the images of one step come to, as base64, on the user's own
 * providers: what Built-in AI takes on every plan (`imageBytes` in
 * `HOSTED_AI_CHAT_STEP_LIMITS`), some twenty screenshots or seven detailed
 * photos. A provider takes far more; one limit for both lets a conversation's
 * images go to either. Images count towards a step's tokens as well
 * (`imageTokens`).
 */
export const CHAT_STEP_IMAGE_BYTES = 4 * 1024 * 1024

/**
 * An image as a step sends it. Its data is base64, which every provider takes
 * as it is: ai-sdk-ollama writes bytes out with Node's `Buffer`, which the
 * extension does not have.
 */
export interface ChatStepImage {
  mediaType: string
  /** The image, as base64. */
  data: string
}

/** The length of `bytes` written as base64, as a step carries them. */
export function base64Length(bytes: number): number {
  return Math.ceil(bytes / 3) * 4
}

function readUint24(data: Uint8Array, offset: number): number {
  return data[offset]! | (data[offset + 1]! << 8) | (data[offset + 2]! << 16)
}

function startsWith(data: Uint8Array, offset: number, text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    if (data[offset + index] !== text.charCodeAt(index)) return false
  }
  return true
}

/** The first bytes of an image, as far as `readWebpSize` reads. */
function headerOf(data: Uint8Array | string): Uint8Array | null {
  if (typeof data !== "string") return data
  try {
    // 40 characters of base64 are 30 bytes: the end of the longest header read.
    return base64ToBytes(data.slice(0, 40))
  } catch {
    return null
  }
}

/**
 * The width and height of a WebP image, from its header, or null for data that
 * is not one. Images are kept as WebP (`prepareChatImage`), so a step's images
 * are measured without decoding them. `data` is the image, or its base64.
 */
export function readWebpSize(image: Uint8Array | string): { width: number; height: number } | null {
  const data = headerOf(image)
  if (
    data === null ||
    data.length < 30 ||
    !startsWith(data, 0, "RIFF") ||
    !startsWith(data, 8, "WEBP")
  )
    return null
  if (startsWith(data, 12, "VP8X")) {
    return { width: readUint24(data, 24) + 1, height: readUint24(data, 27) + 1 }
  }
  if (startsWith(data, 12, "VP8L")) {
    const bits = data[21]! | (data[22]! << 8) | (data[23]! << 16) | (data[24]! << 24)
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  if (startsWith(data, 12, "VP8 ")) {
    return {
      width: (data[26]! | (data[27]! << 8)) & 0x3fff,
      height: (data[28]! | (data[29]! << 8)) & 0x3fff,
    }
  }
  return null
}

/**
 * How a model counts an image, by the family it is of. Each was measured on
 * screenshots at `CHAT_IMAGE_MAX_EDGE` through its provider's own count, but
 * OpenAI's minis, which are counted as OpenAI's vision guide says.
 * - `claude`: a token for each 28 by 28 pixels, the image taken as it is at
 *   this size. Also the count for a model of no known family: of the others,
 *   only OpenAI's minis count more.
 * - `openai`: GPT-5.2 and every GPT since, GPT-6 Luna and Sol among them, 1.2
 *   tokens for each 32 by 32 pixels. GPT-4o, 4.1, 5 and 5.1 count fewer, in
 *   tiles; GPT-4.1 nano and GPT-5 nano, both being retired, count more.
 * - `gpt-4.1-mini`: 1.62 tokens for each 32 by 32 pixels.
 * - `gpt-4o-mini`: 2,833 tokens, and 5,667 for each tile (`openAiTiles`): some
 *   37,000 for a screenshot, as OpenAI bills it.
 * - `gemini`: some 1,100 an image, whatever its size.
 * - `deepseek`: a token for each 40 by 40 pixels, at most 1,024.
 */
export type ChatImageFamily =
  | "claude"
  | "openai"
  | "gpt-4.1-mini"
  | "gpt-4o-mini"
  | "gemini"
  | "deepseek"

/**
 * The 512 by 512 pixel tiles OpenAI counts an image in, at the detail it picks
 * when it is not told one: the image brought within 2048 by 2048 pixels, then
 * down to 768 on its short side. Neither step makes an image larger.
 */
function openAiTiles(width: number, height: number): number {
  let scale = Math.min(1, 2048 / Math.max(width, height))
  scale *= Math.min(1, 768 / (Math.min(width, height) * scale))
  const tiles = (side: number) => Math.ceil(Math.floor(side * scale) / 512)
  return tiles(width) * tiles(height)
}

/** About how many tokens a model of `family` counts an image of this size. */
export function imageTokens(family: ChatImageFamily, width: number, height: number): number {
  const patches = (size: number) => Math.ceil(width / size) * Math.ceil(height / size)
  switch (family) {
    case "openai":
      return Math.ceil(patches(32) * 1.2)
    case "gpt-4.1-mini":
      return Math.ceil(patches(32) * 1.62)
    case "gpt-4o-mini":
      return 2_833 + 5_667 * openAiTiles(width, height)
    case "gemini":
      return 1_120
    case "deepseek":
      return Math.min(1_024, patches(40))
    default:
      return patches(28)
  }
}

/**
 * What a model is given in place of an image it is not sent, by why.
 * - `room`: left out of an earlier turn to save room. The model saw it then.
 * - `model`: the model the conversation is on cannot read images.
 * - `dropped`: the user had the conversation go on without its images, after a
 *   model could not take them.
 * - `missing`: no longer kept in this browser.
 */
export type ChatImageLeftOut = "room" | "model" | "dropped" | "missing"

export const LEFT_OUT_IMAGE_NOTES: Record<ChatImageLeftOut, string> = {
  room: "[An image the user attached here was left out to save room. You saw it when it came and can no longer see it: what you said of it stands.]",
  model:
    "[An image the user attached here was left out: the model the conversation is on now cannot read images. If the user asks about it, tell them to pick a model that can.]",
  dropped:
    "[An image the user attached here was left out: a model could not take it, and the user had the conversation go on without it.]",
  missing:
    "[An image the user attached here was left out: it is no longer kept in this browser. If the user asks about it, ask them to attach it again.]",
}
