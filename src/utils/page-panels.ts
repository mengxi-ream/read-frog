import { useSyncExternalStore } from "react"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { isInPageFrame } from "@/utils/in-page-frame"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"

/**
 * What is open over the page. The floating button, the selection toolbar, the gestures and picture
 * translation have no store in common, and on a phone one has to make way for the other: there is
 * no room beside it, and a finger does one thing.
 */
export type PagePanel =
  | "annotationMode"
  | "floatingButtonPanel"
  /** A phone's list of what is written in a picture. */
  | "pictureList"
  | "selectionToolbar"
  | "selectionWindow"

/** What lies where a phone's list of a picture does, so that the later of the two stays. */
export const PANELS_IN_PLACE_OF_PICTURE_LIST: readonly PagePanel[] = [
  "floatingButtonPanel",
  "selectionToolbar",
  "selectionWindow",
]

/** What a frame posts to the top page, which has the floating button, about its own window. */
const FRAME_MESSAGE = { source: "read-frog-ext", type: "selectionWindowInFrame" } as const

const openCounts: Record<PagePanel, number> = {
  annotationMode: 0,
  floatingButtonPanel: 0,
  pictureList: 0,
  selectionToolbar: 0,
  selectionWindow: 0,
}
/**
 * The frames that have a selection window open, by the name each gives itself: the last message of
 * a frame that goes to another page has no `source` to tell it by.
 */
const framesWithWindow = new Set<string>()
const listeners = new Set<() => void>()
const openingListeners = new Set<(panel: PagePanel) => void>()

function notify() {
  for (const listener of listeners) listener()
}

function hearFrame({ source, data }: MessageEvent) {
  // Most of what a page posts is to itself, and to read `data` is to copy it.
  if (source === window) return
  if (data?.source !== FRAME_MESSAGE.source || data.type !== FRAME_MESSAGE.type) return
  if (data.isOpen === true) framesWithWindow.add(data.frame)
  else framesWithWindow.delete(data.frame)
  notify()
}

/**
 * A press in the page leaves a frame's window open, and may be to scroll away from it. The floating
 * button is not to wait for a window that is out of sight.
 */
function forgetFrames() {
  if (framesWithWindow.size === 0) return
  framesWithWindow.clear()
  notify()
}

function listenToFrames() {
  if (window.top !== window || !isPhoneOrTabletBrowser()) return
  window.addEventListener("message", hearFrame)
  document.addEventListener("pointerdown", forgetFrames, { capture: true, passive: true })
}

function stopListeningToFrames() {
  window.removeEventListener("message", hearFrame)
  document.removeEventListener("pointerdown", forgetFrames, { capture: true })
  framesWithWindow.clear()
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) listenToFrames()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) stopListeningToFrames()
  }
}

let ownName: string | undefined

function tellTopPage(isOpen: boolean) {
  // Our own page in a frame must never post to the page it is in (utils/in-page-frame.ts).
  if (window.top === window || isInPageFrame() || !isPhoneOrTabletBrowser()) return
  ownName ??= getRandomUUID()
  window.top?.postMessage({ ...FRAME_MESSAGE, frame: ownName, isOpen }, "*")
}

const handlePageHide = () => tellTopPage(false)

function addOpen(panel: PagePanel, by: 1 | -1) {
  openCounts[panel] += by
  notify()
  if (by === 1) for (const listener of openingListeners) listener(panel)
  if (panel !== "selectionWindow") return
  const isOpen = openCounts[panel] > 0
  tellTopPage(isOpen)
  // The frame can go with its window open.
  if (isOpen) window.addEventListener("pagehide", handlePageHide)
  else window.removeEventListener("pagehide", handlePageHide)
}

/** Says a panel is open, until what it returns is called: made to be an effect's return value. */
export function markPagePanelOpen(panel: PagePanel): () => void {
  addOpen(panel, 1)
  return () => addOpen(panel, -1)
}

/**
 * Calls `onOpen` as one of these opens in this document: not for one that is open already, as a
 * pinned window is, but for a second one beside it.
 */
export function watchPagePanelsOpening(
  panels: readonly PagePanel[],
  onOpen: () => void,
): () => void {
  const listener = (panel: PagePanel) => {
    if (panels.includes(panel)) onOpen()
  }
  openingListeners.add(listener)
  return () => openingListeners.delete(listener)
}

/** In this document: a frame's own windows count only in `usePagePanelOpen`. */
export function isPagePanelOpen(panel: PagePanel): boolean {
  return openCounts[panel] > 0
}

export function usePagePanelOpen(panel: PagePanel): boolean {
  const isOpen = () =>
    isPagePanelOpen(panel) || (panel === "selectionWindow" && framesWithWindow.size > 0)
  return useSyncExternalStore(subscribe, isOpen, isOpen)
}
