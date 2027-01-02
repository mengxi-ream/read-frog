import type { MangaCanvasDraw } from "@read-frog/api-contract"

// How the content script and the canvas recorder in the page (./canvas-recorder.ts) talk: DOM
// events with string details, the one kind of detail that passes between the page's world and
// the content script's in every browser.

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
