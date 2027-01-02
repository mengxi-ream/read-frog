import type { MangaPageElement } from "./page-geometry"
import type {
  MangaCanvasRecipe,
  MangaCanvasReply,
  MangaCanvasSourceFile,
  MangaCanvasState,
} from "@/utils/manga/canvas-protocol"
import type {
  MangaPictureAddress,
  MangaReadFailure,
  MangaSourceRequest,
} from "@/utils/manga/protocol"
import { Sha256Hex } from "@/utils/hash"
import {
  MANGA_CANVAS_HURRY_EVENT,
  MANGA_CANVAS_LOOK_EVENT,
  MANGA_CANVAS_READ_EVENT,
  MANGA_CANVAS_REPLY_EVENT,
} from "@/utils/manga/canvas-protocol"
import { fetchPageImage } from "@/utils/manga/fetch-page-image"
import { sendMessage } from "@/utils/message"
import { layoutOffset } from "./page-geometry"
import { whileLetRead } from "./read-leave"
import { refererFor, wholeReferrerFor } from "./referrer"

/** The size of a canvas's small copy, in pixels. */
const PRINT_PIXELS = 16_384
/**
 * How the key of a canvas begins that is known by its pixels only: there is no recorder, or it
 * can't say what the canvas was drawn from.
 */
export const PRINT_KEY = "print:"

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
 * Names the picture an `<img>` shows or is loading; null while the site has something else in
 * its place.
 */
function imageKey(image: HTMLImageElement): string | null {
  const address = imageAddress(image)
  if (!address || isSvgAddress(address)) return null
  const sources = image.closest("picture")?.querySelectorAll("source") ?? []
  const sizes = [...sources, image].map(({ srcset }) => srcset).filter(Boolean)
  // The browser takes another file of these as the window or the zoom changes, for the same page.
  return `img:${sizes.length > 0 ? [image.src, ...sizes].join(" ") : address}`
}

function stripsOf(box: HTMLElement): HTMLImageElement[] {
  return [...box.querySelectorAll("img")]
}

/**
 * Names the picture a page shows or is loading, as far as its addresses tell (see
 * `MangaPageLook`): null for a canvas, which has none.
 */
export function pageKey(element: MangaPageElement): string | null {
  if (element instanceof HTMLImageElement) return imageKey(element)
  if (element instanceof HTMLCanvasElement) return null
  const keys = stripsOf(element).map(imageKey)
  return keys.length > 0 && !keys.includes(null) ? `strips:${keys.join(" ")}` : null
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

async function readFile(url: string, mayBeLet: boolean): Promise<string | null> {
  try {
    const file = await fetchPageImage(url, fetch, mayBeLet ? whileLetRead : undefined)
    return await blobToBase64(file)
  } catch {
    return null
  }
}

/** The width layout gives `element`, with the fractions `offsetWidth` rounds away. */
function layoutWidth(element: HTMLElement): number {
  return Number.parseFloat(getComputedStyle(element).width) || element.offsetWidth
}

/** An `<img>`, or the strips of a page put together again, as large as the site's files are. */
function copyPicture(element: MangaPageElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas")
  if (element instanceof HTMLImageElement) {
    canvas.width = element.naturalWidth
    canvas.height = element.naturalHeight
    canvas.getContext("2d")?.drawImage(element, 0, 0)
    return canvas
  }
  const strips = stripsOf(element)
  const scale = strips[0]!.naturalWidth / layoutWidth(strips[0]!)
  canvas.width = Math.round(layoutWidth(element) * scale)
  canvas.height = Math.round(element.offsetHeight * scale)
  const context = canvas.getContext("2d")
  const box = layoutOffset(element)
  for (const strip of strips) {
    const { left, top } = layoutOffset(strip)
    const [x, y] = [(left - box.left) * scale, (top - box.top) * scale]
    context?.drawImage(strip, Math.round(x), Math.round(y))
  }
  return canvas
}

/** The pixels on screen as a PNG; null while there are none, or when the page may not read them. */
async function readPixels(element: MangaPageElement): Promise<string | null> {
  try {
    if (!isLoaded(element)) return null
    const canvas = element instanceof HTMLCanvasElement ? element : copyPicture(element)
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      try {
        canvas.toBlob(resolve, "image/png")
      } catch (error) {
        reject(error)
      }
    })
    return blob ? await blobToBase64(blob) : null
  } catch {
    // Another origin's picture, unless the site asked for it with `crossorigin`.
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
 * What the recorder knows of `canvas`; null without one: the page is from before it came, no rule
 * bundled with this version marks the site as a canvas site, or the browser runs no scripts in the
 * page's world.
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
  /**
   * Names the picture the page shows; null for a canvas that can't be read, if no recorder can
   * tell what it was drawn from either.
   */
  key: string | null
}

function picturesOf(element: MangaPageElement): HTMLImageElement[] {
  return element instanceof HTMLImageElement ? [element] : stripsOf(element)
}

/**
 * Names the picture a page shows, as `pageKey` does, and for a canvas as the recorder does: null where
 * there is none, or none that is all drawn.
 */
export function shownKey(element: MangaPageElement): string | null {
  if (!(element instanceof HTMLCanvasElement)) return pageKey(element)
  const state = recordedState(element)
  return state && !state.drawing && state.picture !== null ? `canvas:${state.picture}` : null
}

/** Whether the pictures of a page are all there. A canvas has none to wait for. */
export function isLoaded(element: MangaPageElement): boolean {
  if (element instanceof HTMLCanvasElement) return true
  const pictures = picturesOf(element)
  return pictures.length > 0 && pictures.every((image) => image.complete && image.naturalWidth > 0)
}

/** The pictures that were told to load ahead of the reader (`hurryPictures`). */
const hurried = new WeakSet<HTMLImageElement>()
/** Those that the site's own loader was told to put in (`hurryLoader`). */
const loaderTold = new WeakSet<MangaPageElement>()

export function wasHurried(element: MangaPageElement): boolean {
  return picturesOf(element).some((image) => hurried.has(image))
}

export function wasLoaderTold(element: MangaPageElement): boolean {
  return loaderTold.has(element)
}

/**
 * Has a page's `loading="lazy"` pictures load now. The browser waits with them until the reader
 * is a window or two away, and the pages translated ahead may be further. They aren't made lazy
 * again: Firefox would load each anew as the reader comes to it, also one still on its way.
 * A canvas is drawn by the site's reader, which the recorder tells.
 */
export function hurryPictures(element: MangaPageElement) {
  if (element instanceof HTMLCanvasElement) {
    element.dispatchEvent(new CustomEvent(MANGA_CANVAS_HURRY_EVENT, { detail: "", composed: true }))
    return
  }
  for (const image of picturesOf(element)) {
    if (image.loading !== "lazy") continue
    hurried.add(image)
    image.loading = "eager"
  }
}

/**
 * Has the site's own loader put the picture in `image`, where it has something else there until the
 * reader comes near: once. That of many sites, jquery.lazyload, waits for an event on each picture that
 * it sends itself. Some decrypt the picture then, so that its address alone would be of no use.
 */
export function hurryLoader(image: HTMLImageElement) {
  if (loaderTold.has(image)) return
  loaderTold.add(image)
  image.dispatchEvent(new Event("appear"))
}

/** Looks at a page: null while its picture isn't there, still loading or not all drawn. */
export function lookAtPage(element: MangaPageElement): MangaPageLook | null {
  if (!(element instanceof HTMLCanvasElement)) {
    const key = pageKey(element)
    return key && isLoaded(element) ? { key } : null
  }
  const state = recordedState(element)
  if (state?.drawing) return null
  if (state && state.picture !== null) return { key: `canvas:${state.picture}` }
  const print = printOf(element)
  if (print?.blank) return null
  return { key: print && `${PRINT_KEY}${print.hash}` }
}

const UNUSABLE: MangaReadFailure = { reason: "unusable", status: null }

/** Whether the background may get a picture at `address` for this page: a file, only for a local one. */
export function isFetchable(address: string): boolean {
  return (
    address.startsWith("http") ||
    (address.startsWith("file:") && window.location.protocol === "file:")
  )
}

/** What the background needs to fetch a picture of the page's at `url`. */
export function pictureAddress(url: string, image?: HTMLImageElement): MangaPictureAddress {
  const { origin, protocol } = window.location
  // Firefox has no origin for a local page, only "null".
  const page = protocol === "file:" ? "file://" : origin
  const wholeReferrer = wholeReferrerFor(url, image)
  return { url, page, referrer: refererFor(url, image), wholeReferrer }
}

/** A file its reader drew a canvas from, as base64: the recorder's copy, or the background's. */
async function readSourceFile(file: MangaCanvasSourceFile): Promise<string | MangaReadFailure> {
  if (file.base64) return file.base64
  if (!file.url) return UNUSABLE
  try {
    const answer = await sendMessage("fetchMangaImageBytes", pictureAddress(file.url))
    return "base64" in answer ? answer.base64 : answer
  } catch {
    return { reason: "unreachable", status: null }
  }
}

/** The files a canvas page was drawn from, and how, as the recorder has them. */
async function readDrawing(
  canvas: HTMLCanvasElement,
): Promise<MangaSourceRequest | MangaReadFailure> {
  // The recorder always replies: it gives a file up by itself when its server falls silent.
  const recipe = await new Promise<MangaCanvasRecipe | null>((resolve) => {
    const { ask, stop } = askRecorder(canvas, MANGA_CANVAS_READ_EVENT, (reply) => {
      if (!("recipe" in reply)) return
      stop()
      resolve(reply.recipe)
    })
    ask()
  })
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
 * way), or by its file, read by the page (a `blob:` picture, or one only the page may fetch, for
 * which the browser may have to be told to let it: see ./read-leave.ts); a
 * canvas by its reader's files and draws, or before those by its pixels where the draws don't
 * tell all; and last either by the pixels it shows, which make other bytes than the site's, and
 * maybe others in another browser: its readers may not share its place in the cache. A page in
 * strips has only its pixels, as no file of the site's is the whole page.
 */
export type MangaCaptureMethod = "address" | "file" | "drawing" | "pixels"

export type MangaCaptureResult =
  | { kind: "source"; method: MangaCaptureMethod; source: MangaSourceRequest }
  | ({ kind: "unreadable" } & MangaReadFailure)
  /** A canvas drawn before the recorder came: it can be sent once its reader draws it again. */
  | { kind: "missed" }

/**
 * The page's picture, the first way that works of those after `after`. `refused`: its server
 * wouldn't give it to the background.
 */
export async function captureMangaPage(
  element: MangaPageElement,
  after: MangaCaptureMethod | null = null,
  refused = false,
): Promise<MangaCaptureResult> {
  let failure = UNUSABLE
  let missed = false
  if (element instanceof HTMLImageElement) {
    const address = imageAddress(element)
    const shown = { width: element.naturalWidth, height: element.naturalHeight }
    if (address && isFetchable(address) && after === null) {
      const source = { kind: "url", ...pictureAddress(address, element), shown } as const
      return { kind: "source", method: "address", source }
    }
    // The site's scripts can then read it too: nothing but a picture the page shows by now.
    const mayBeLet = refused && isLoaded(element)
    const mayRead = after === null || after === "address"
    const file = address && mayRead && (await readFile(address, mayBeLet))
    if (file) {
      return { kind: "source", method: "file", source: { kind: "bytes", base64: file, shown } }
    }
  } else if (element instanceof HTMLCanvasElement && after === null) {
    let state = recordedState(element)
    if (!state) {
      await sendMessage("recordMangaCanvases")
      state = recordedState(element)
    }
    if (state && state.picture !== null) {
      const pixels = state.exact ? null : await readPixels(element)
      if (pixels) return asPixels(pixels)
      const drawing = await readDrawing(element)
      if ("kind" in drawing) return { kind: "source", method: "drawing", source: drawing }
      failure = drawing
    }
    missed = !!state?.late && state.picture === null
  }
  if (after !== "pixels") {
    const pixels = await readPixels(element)
    if (pixels) return asPixels(pixels)
  }
  return missed ? { kind: "missed" } : { kind: "unreadable", ...failure }
}

function asPixels(base64: string): MangaCaptureResult {
  return { kind: "source", method: "pixels", source: { kind: "bytes", base64 } }
}
