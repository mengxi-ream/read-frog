import type { MangaCanvasDraw } from "./contract"

// How the content script and the canvas recorder in the page (./canvas-recorder.ts) talk: DOM
// events with string details, the one kind of detail that passes between the page's world and
// the content script's in every browser.

/** Dispatched by the content script on a canvas; the detail is the request's id. */
export const MANGA_CANVAS_REQUEST_EVENT = "read-frog-manga-canvas-request"

/** Dispatched by the recorder on the document; the detail is a `MangaCanvasReply` as JSON. */
export const MANGA_CANVAS_REPLY_EVENT = "read-frog-manga-canvas-reply"

/**
 * Dispatched by the recorder on a canvas once its reader stopped drawing on it for a moment;
 * the detail is the drawing's version, which goes up whenever the canvas was cleared or drawn
 * over whole: a reader that turns pages on one canvas has drawn another page.
 */
export const MANGA_CANVAS_DRAWN_EVENT = "read-frog-manga-canvas-drawn"

/** A file a canvas page was drawn from: its bytes, or where the extension may fetch them. */
export interface MangaCanvasSourceFile {
  base64: string | null
  url: string | null
}

export interface MangaCanvasRecipe {
  width: number
  height: number
  version: number
  sources: MangaCanvasSourceFile[]
  draws: MangaCanvasDraw[]
}

export interface MangaCanvasReply {
  id: string
  /** Null when the recorder can't say how the canvas was drawn. */
  recipe: MangaCanvasRecipe | null
}
