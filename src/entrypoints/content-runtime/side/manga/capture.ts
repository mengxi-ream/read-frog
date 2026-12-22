import type { MangaPageElement } from "./overlay"
import type { MangaCanvasRecipe, MangaCanvasReply } from "@/utils/manga/canvas-protocol"
import type { MangaSourceRequest } from "@/utils/manga/protocol"
import { MANGA_CANVAS_REPLY_EVENT, MANGA_CANVAS_REQUEST_EVENT } from "@/utils/manga/canvas-protocol"
import { MANGA_IMAGE_ACCEPT } from "@/utils/manga/protocol"
import { sendMessage } from "@/utils/message"

// How a page's picture gets to the background: as its address, which the background fetches
// (the site's bytes as served, with no CORS in the way); as bytes the page itself read (a
// `blob:` picture, or one only the page may fetch); as a canvas page's source files and draws,
// from the recorder in the page; or, last, as the pixels on screen, which change the bytes and
// so cache for this reader only.

/** The address an `<img>` shows. */
export function imageAddress(image: HTMLImageElement): string | null {
  const address = image.currentSrc || image.src
  return address || null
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

async function readBytes(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      credentials: "include",
      headers: url.startsWith("http") ? { Accept: MANGA_IMAGE_ACCEPT } : undefined,
    })
    if (!response.ok) return null
    return await blobToBase64(await response.blob())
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

let nextRequestId = 0

/**
 * How the site's reader drew `canvas`, from the recorder in the page; "absent" when no recorder
 * answers: the site's canvases aren't recorded (a browser without page-world scripts, or a site
 * the rules mark as an image site).
 */
export function requestCanvasRecipe(
  canvas: HTMLCanvasElement,
  timeoutMs = 2000,
): Promise<MangaCanvasRecipe | null | "absent"> {
  const id = `${Date.now()}-${nextRequestId++}`
  return new Promise((resolve) => {
    const onReply = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail
      if (typeof detail !== "string") return
      let reply: MangaCanvasReply
      try {
        reply = JSON.parse(detail) as MangaCanvasReply
      } catch {
        return
      }
      if (reply.id !== id) return
      finish(reply.recipe)
    }
    const timer = setTimeout(() => finish("absent"), timeoutMs)
    function finish(value: MangaCanvasRecipe | null | "absent") {
      clearTimeout(timer)
      document.removeEventListener(MANGA_CANVAS_REPLY_EVENT, onReply)
      resolve(value)
    }
    document.addEventListener(MANGA_CANVAS_REPLY_EVENT, onReply)
    canvas.dispatchEvent(
      new CustomEvent(MANGA_CANVAS_REQUEST_EVENT, { detail: id, bubbles: false, composed: true }),
    )
  })
}

async function canvasSource(
  canvas: HTMLCanvasElement,
  recipe: MangaCanvasRecipe,
): Promise<MangaSourceRequest | null> {
  const sources = await Promise.all(
    recipe.sources.map(async (file) => {
      if (file.base64) return file.base64
      if (!file.url) return null
      return (
        (await readBytes(file.url)) ??
        (await sendMessage("fetchMangaImageBytes", {
          url: file.url,
          referrer: window.location.href,
        }).catch(() => null))
      )
    }),
  )
  if (sources.some((source) => source === null)) return null
  if (recipe.width !== canvas.width || recipe.height !== canvas.height) return null
  return {
    kind: "canvas",
    width: recipe.width,
    height: recipe.height,
    sources: sources as string[],
    draws: recipe.draws,
  }
}

export type MangaCaptureResult =
  | { kind: "source"; source: MangaSourceRequest; recipeVersion: number | null }
  /** Nothing the page can read: the site keeps its pictures from extensions. */
  | { kind: "blocked" }
  /** The picture isn't there yet, or the canvas is still being drawn. */
  | { kind: "notReady" }

/** The first way to send a page: its address when the background can fetch it. */
export async function captureMangaPage(element: MangaPageElement): Promise<MangaCaptureResult> {
  if (element instanceof HTMLImageElement) {
    const address = imageAddress(element)
    if (!address || !element.complete || !element.naturalWidth) return { kind: "notReady" }
    if (address.startsWith("http")) {
      return {
        kind: "source",
        source: { kind: "url", url: address, referrer: window.location.href },
        recipeVersion: null,
      }
    }
    return await readOnPage(element)
  }
  const recipe = await requestCanvasRecipe(element)
  if (recipe !== "absent" && recipe !== null) {
    const source = await canvasSource(element, recipe)
    if (source) return { kind: "source", source, recipeVersion: recipe.version }
  }
  const pixels = await readPixels(element)
  return pixels
    ? { kind: "source", source: { kind: "bytes", base64: pixels }, recipeVersion: null }
    : { kind: "blocked" }
}

/** After the background couldn't fetch a picture: the page reads it, the file or its pixels. */
export async function readOnPage(element: MangaPageElement): Promise<MangaCaptureResult> {
  if (element instanceof HTMLImageElement) {
    const address = imageAddress(element)
    const bytes = address ? await readBytes(address) : null
    if (bytes)
      return { kind: "source", source: { kind: "bytes", base64: bytes }, recipeVersion: null }
  }
  const pixels = await readPixels(element)
  return pixels
    ? { kind: "source", source: { kind: "bytes", base64: pixels }, recipeVersion: null }
    : { kind: "blocked" }
}
