import type { Point } from "@/types/dom"

// Picture translation runs in the side UI's part of the content runtime
// (entrypoints/content-runtime/side/image-translation). What the other parts ask of it goes
// through here: they share one instance of this module.

export interface PictureActions {
  /**
   * The picture the hover translation hotkey means at a point. Null where it means `block`, what it
   * would translate there otherwise: on text of that which lies on the picture, and for an account
   * known to have no picture translation, unless this one is translated.
   */
  hotkeyPictureAt: (point: Point, block: Element | null) => HTMLImageElement | null
  /**
   * Translates the picture, or takes its translation off; false for an account without picture
   * translation, or one that couldn't be told in time.
   */
  toggleByHotkey: (image: HTMLImageElement) => Promise<boolean>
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
