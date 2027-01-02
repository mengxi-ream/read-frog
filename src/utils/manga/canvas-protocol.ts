import type { MangaCanvasDraw } from "@read-frog/api-contract"

// How the content script and the canvas recorder in the page (./canvas-recorder.ts) talk: DOM
// events with string details, the one kind of detail that passes between the page's world and
// the content script's in every browser. An element that isn't in the document passes as the
// `relatedTarget` of a mouse event.

/**
 * Dispatched by the content script on a canvas; the detail is the request's id. The recorder
 * replies with a `MangaCanvasState` before the dispatch returns: no reply, no recorder.
 */
export const MANGA_CANVAS_LOOK_EVENT = "read-frog-manga-canvas-look"

/**
 * Dispatched by the content script on a canvas; the detail is the request's id. The recorder
 * replies with a `MangaCanvasRecipe`, once it has read the files.
 */
export const MANGA_CANVAS_READ_EVENT = "read-frog-manga-canvas-read"

/** Dispatched by the recorder on the document; the detail is a `MangaCanvasReply` as JSON. */
export const MANGA_CANVAS_REPLY_EVENT = "read-frog-manga-canvas-reply"

/**
 * Dispatched by the recorder on a canvas once a page is drawn: its reader stopped for a moment,
 * or goes on drawing what is the same one, as far as can be told. And before that, as soon as the
 * page that was there is gone.
 */
export const MANGA_CANVAS_DRAWN_EVENT = "read-frog-manga-canvas-drawn"

/**
 * Dispatched by the content script on a canvas its reader is to draw now, though it isn't near the
 * window yet; the detail is empty.
 */
export const MANGA_CANVAS_HURRY_EVENT = "read-frog-manga-canvas-hurry"

/**
 * Dispatched by the content script on the empty box of a page whose picture the site's reader is to
 * put in now, though the window isn't near yet; the detail is empty.
 */
export const MANGA_PLACE_HURRY_EVENT = "read-frog-manga-place-hurry"

/**
 * Dispatched by the content script on a page; the detail is how many of the next ones are wanted.
 * The recorder replies with those that the site's reader has ready out of the document, the next
 * one first: a `MANGA_READY_PAGE_EVENT` each, before the dispatch returns.
 */
export const MANGA_READY_PAGES_ASK_EVENT = "read-frog-manga-ready-pages-ask"

/** Dispatched by the recorder on the document; `relatedTarget` is a page that isn't in there yet. */
export const MANGA_READY_PAGE_EVENT = "read-frog-manga-ready-page"

/** Dispatched by the recorder on the document: the site's reader has another page ready. */
export const MANGA_PAGE_READIED_EVENT = "read-frog-manga-page-readied"

/**
 * The largest page a request may carry: the contract's `MANGA_MAX_SIDE_PX` and
 * `MANGA_MAX_PIXELS`. From there, they would bring its schemas into every page the recorder is
 * in, many times its own size.
 */
export const MANGA_CANVAS_MAX_SIDE_PX = 16_384
export const MANGA_CANVAS_MAX_PIXELS = 40_000_000

/** What the recorder knows of a canvas. */
export interface MangaCanvasState {
  /** Its reader drew on it a moment ago and may not be done: the drawn event follows. */
  drawing: boolean
  /**
   * Names what it shows: the same files drawn in the same places have the same number, on
   * whichever canvas. Null when there is no recipe for it.
   */
  picture: number | null
  /** Its recipe makes the very picture it shows: no filter, say, is missing. */
  exact: boolean
  /** The recorder came to a page that was already there: it may have missed what was drawn. */
  late: boolean
}

/** A file a canvas page was drawn from: its bytes, or where the extension may fetch them. */
export interface MangaCanvasSourceFile {
  base64: string | null
  url: string | null
}

export interface MangaCanvasRecipe {
  width: number
  height: number
  sources: MangaCanvasSourceFile[]
  draws: MangaCanvasDraw[]
}

export type MangaCanvasReply = { id: string } & (
  | { state: MangaCanvasState }
  /** Null when the recorder can't say how the canvas was drawn. */
  | { recipe: MangaCanvasRecipe | null }
)
