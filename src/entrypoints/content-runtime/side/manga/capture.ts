import type { MangaPageElement } from "./page-geometry"
import type {
  MangaCanvasRecipe,
  MangaCanvasReply,
  MangaCanvasSourceFile,
  MangaCanvasState,
} from "@/utils/manga/canvas-protocol"
import type { MangaReadFailure, MangaSourceRequest } from "@/utils/manga/protocol"
import { Sha256Hex } from "@/utils/hash"
import {
  MANGA_CANVAS_LOOK_EVENT,
  MANGA_CANVAS_READ_EVENT,
  MANGA_CANVAS_REPLY_EVENT,
} from "@/utils/manga/canvas-protocol"
import { fetchPageImage } from "@/utils/manga/fetch-page-image"
import { sendMessage } from "@/utils/message"

/** A canvas page's files take as long as its site's servers do; this long, they aren't coming. */
const READ_TIMEOUT_MS = 30_000
/** The size of a canvas's small copy, in pixels. */
const PRINT_PIXELS = 16_384

/** The address an `<img>` shows. */
export function imageAddress(image: HTMLImageElement): string | null {
  const address = image.currentSrc || image.src
  return address || null
}

/** An SVG is what a lazy reader shows until the page's own picture comes. */
function isSvgAddress(address: string): boolean {
  return /^data:image\/svg|^[^?#]*\.svg(?:[?#]|$)/i.test(address)
}

/**
 * Names the picture an `<img>` shows or is loading (see `MangaPageLook`); null while the site
 * has something else in its place.
 */
export function imageKey(image: HTMLImageElement): string | null {
  const address = imageAddress(image)
  return address && !isSvgAddress(address) ? `img:${address}` : null
}

/**
 * A Blob's bytes as base64, by way of a data URL. In Firefox the bytes a content script reads
 * from a response or a page's canvas belong to the page's compartment, where a view over them
 * can't be read ("Permission denied to access property constructor"); a data URL comes back as
 * a plain string.
 */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener("load", () => {
      const url = typeof reader.result === "string" ? reader.result : ""
      resolve(url.slice(url.indexOf(",") + 1))
    })
    reader.addEventListener("error", () => reject(reader.error))
    reader.readAsDataURL(blob)
  })
}

async function readFile(url: string): Promise<string | null> {
  try {
    const response = await fetchPageImage(url)
    return response.ok ? await blobToBase64(await response.blob()) : null
  } catch {
    return null
  }
}

/** The pixels on screen as a PNG; null when the site's picture comes from another origin. */
async function readPixels(element: MangaPageElement): Promise<string | null> {
  try {
    let canvas: HTMLCanvasElement
    if (element instanceof HTMLCanvasElement) {
      canvas = element
    } else {
      if (!element.complete || !element.naturalWidth) return null
      canvas = document.createElement("canvas")
      canvas.width = element.naturalWidth
      canvas.height = element.naturalHeight
      canvas.getContext("2d")?.drawImage(element, 0, 0)
    }
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      try {
        canvas.toBlob(resolve, "image/png")
      } catch (error) {
        reject(error)
      }
    })
    return blob ? await blobToBase64(blob) : null
  } catch {
    // A canvas with another origin's pictures on it can't be read.
    return null
  }
}

/**
 * What a canvas shows, from a small copy: a hash to tell one picture from another, and whether
 * it is all one colour, as a canvas is until its page is drawn. Null when it can't be read.
 * Compared as data URLs, which are strings, for Firefox (see `blobToBase64`).
 */
function printOf(canvas: HTMLCanvasElement): { hash: string; blank: boolean } | null {
  const { width, height } = canvas
  if (!width || !height) return { hash: "", blank: true }
  const scale = Math.min(1, Math.sqrt(PRINT_PIXELS / (width * height)))
  const copy = document.createElement("canvas")
  copy.width = Math.max(1, Math.round(width * scale))
  copy.height = Math.max(1, Math.round(height * scale))
  const context = copy.getContext("2d")
  if (!context) return null
  try {
    context.imageSmoothingQuality = "high"
    context.drawImage(canvas, 0, 0, copy.width, copy.height)
    const shown = copy.toDataURL()
    // Its first pixel, all over.
    context.globalCompositeOperation = "copy"
    context.imageSmoothingEnabled = false
    context.drawImage(copy, 0, 0, 1, 1, 0, 0, copy.width, copy.height)
    return { hash: Sha256Hex(shown), blank: copy.toDataURL() === shown }
  } catch {
    return null
  }
}

let nextRequestId = 0

/** A request to the recorder in the page about `canvas`; `onReply` hears its replies until `stop`. */
function askRecorder(
  canvas: HTMLCanvasElement,
  event: string,
  onReply: (reply: MangaCanvasReply) => void,
): { ask: () => void; stop: () => void } {
  const id = `${Date.now()}-${nextRequestId++}`
  const listener = (replied: Event) => {
    const detail = (replied as CustomEvent<unknown>).detail
    if (typeof detail !== "string") return
    try {
      const reply = JSON.parse(detail) as MangaCanvasReply
      if (reply.id === id) onReply(reply)
    } catch {}
  }
  document.addEventListener(MANGA_CANVAS_REPLY_EVENT, listener)
  return {
    ask: () => canvas.dispatchEvent(new CustomEvent(event, { detail: id, composed: true })),
    stop: () => document.removeEventListener(MANGA_CANVAS_REPLY_EVENT, listener),
  }
}

/**
 * What the recorder knows of `canvas`; null without one: the rules don't mark the site as a
 * canvas site, or the browser runs no scripts in the page's world.
 */
function recordedState(canvas: HTMLCanvasElement): MangaCanvasState | null {
  let state: MangaCanvasState | null = null
  const { ask, stop } = askRecorder(canvas, MANGA_CANVAS_LOOK_EVENT, (reply) => {
    if ("state" in reply) state = reply.state
  })
  // The recorder replies before this returns.
  ask()
  stop()
  return state
}

export interface MangaPageLook {
  /** Names the picture the page shows; null for a canvas that can't be read. */
  key: string | null
}

/** Looks at a page: null while its picture isn't there, still loading or not all drawn. */
export function lookAtPage(element: MangaPageElement): MangaPageLook | null {
  if (element instanceof HTMLImageElement) {
    const key = imageKey(element)
    return key && element.complete && element.naturalWidth ? { key } : null
  }
  const state = recordedState(element)
  if (state?.drawing) return null
  if (state && state.picture !== null) return { key: `canvas:${state.picture}` }
  const print = printOf(element)
  if (print?.blank) return null
  return { key: print && `print:${print.hash}` }
}

const UNUSABLE: MangaReadFailure = { reason: "unusable", status: null }

/** A file its reader drew a canvas from, as base64: the recorder's copy, or the background's. */
async function readSourceFile(file: MangaCanvasSourceFile): Promise<string | MangaReadFailure> {
  if (file.base64) return file.base64
  if (!file.url) return UNUSABLE
  try {
    const answer = await sendMessage("fetchMangaImageBytes", {
      url: file.url,
      referrer: window.location.href,
    })
    return "base64" in answer ? answer.base64 : answer
  } catch {
    return { reason: "unreachable", status: null }
  }
}

/** The files a canvas page was drawn from, and how, as the recorder has them. */
async function readDrawing(
  canvas: HTMLCanvasElement,
): Promise<MangaSourceRequest | MangaReadFailure> {
  const recipe = await new Promise<MangaCanvasRecipe | null | "timeout">((resolve) => {
    const finish = (value: MangaCanvasRecipe | null | "timeout") => {
      clearTimeout(timer)
      stop()
      resolve(value)
    }
    const timer = setTimeout(() => finish("timeout"), READ_TIMEOUT_MS)
    const { ask, stop } = askRecorder(canvas, MANGA_CANVAS_READ_EVENT, (reply) => {
      if ("recipe" in reply) finish(reply.recipe)
    })
    ask()
  })
  if (recipe === "timeout") return { reason: "unreachable", status: null }
  if (!recipe) return UNUSABLE
  const { width, height, draws } = recipe
  const files = await Promise.all(recipe.sources.map(readSourceFile))
  const failure = files.find((file) => typeof file !== "string")
  if (failure) return failure
  return { kind: "canvas", width, height, sources: files as string[], draws }
}

/**
 * The ways a page's picture gets to the background, each tried after the one before: an `<img>`
 * by its address, which the background fetches (the site's bytes as served, with no CORS in the
 * way), or by its file, read by the page (a `blob:` picture, or one only the page may fetch); a
 * canvas by its reader's files and draws; and last either by the pixels it shows, which make
 * other bytes than the site's and so are cached for this reader only.
 */
export type MangaCaptureMethod = "address" | "file" | "drawing" | "pixels"

export type MangaCaptureResult =
  | { kind: "source"; method: MangaCaptureMethod; source: MangaSourceRequest }
  | ({ kind: "unreadable" } & MangaReadFailure)
  /** A canvas drawn before the recorder came: it can be sent once its reader draws it again. */
  | { kind: "missed" }

/** The page's picture, the first way that works of those after `after`. */
export async function captureMangaPage(
  element: MangaPageElement,
  after: MangaCaptureMethod | null = null,
): Promise<MangaCaptureResult> {
  let failure = UNUSABLE
  let missed = false
  if (element instanceof HTMLImageElement) {
    const address = imageAddress(element)
    if (address?.startsWith("http") && after === null) {
      const source = { kind: "url", url: address, referrer: window.location.href } as const
      return { kind: "source", method: "address", source }
    }
    const file = address && (after === null || after === "address") && (await readFile(address))
    if (file) return { kind: "source", method: "file", source: { kind: "bytes", base64: file } }
  } else if (after === null) {
    const state = recordedState(element)
    if (state && state.picture !== null) {
      const drawing = await readDrawing(element)
      if ("kind" in drawing) return { kind: "source", method: "drawing", source: drawing }
      failure = drawing
    }
    missed = !!state?.late && state.picture === null
  }
  if (after !== "pixels") {
    const pixels = await readPixels(element)
    if (pixels) {
      return { kind: "source", method: "pixels", source: { kind: "bytes", base64: pixels } }
    }
  }
  return missed ? { kind: "missed" } : { kind: "unreadable", ...failure }
}
