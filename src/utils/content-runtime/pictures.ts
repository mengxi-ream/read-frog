import type { Point } from "@/types/dom"

// Picture translation runs in the side UI's part of the content runtime
// (entrypoints/content-runtime/side/image-translation). What the other parts ask of it goes
// through here: they share one instance of this module.

export interface PictureActions {
  /**
   * The picture the hover translation hotkey means at a point: null where it means the text, as
   * for an account without picture translation. Tells only once `prepareHotkey` is done.
   */
  hotkeyPictureAt: (point: Point) => HTMLImageElement | null
  /** Finds out what `hotkeyPictureAt` needs to know of the account, if there is a picture. */
  prepareHotkey: (point: Point) => Promise<void>
  /** Translates the picture, or takes its translation off; false where the key doesn't mean it. */
  toggleByHotkey: (image: HTMLImageElement) => boolean
  /** Opens the menu with the two kinds for the picture at a point; false if there is none. */
  openPictureMenuAt: (point: Point) => boolean
}

let actions: PictureActions | null = null

export function setPictureActions(next: PictureActions | null) {
  actions = next
}

/** Null where picture translation doesn't run: in a frame, or on a site the reader turned off. */
export function getPictureActions(): PictureActions | null {
  return actions
}
