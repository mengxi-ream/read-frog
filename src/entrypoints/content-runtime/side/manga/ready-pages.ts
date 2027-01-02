import type { MangaPageElement } from "./page-geometry"
import { MANGA_READY_PAGE_EVENT, MANGA_READY_PAGES_ASK_EVENT } from "@/utils/manga/canvas-protocol"

/**
 * The next pages after `page`, `count` at most and the next one first, that the site's reader has
 * ready and will only put in the document as they are turned to. None where there is no recorder
 * (utils/manga/canvas-recorder.ts): nothing else can find them.
 */
export function readyPagesAfter(page: MangaPageElement, count: number): MangaPageElement[] {
  const ready: MangaPageElement[] = []
  const hear = (event: Event) => {
    const { relatedTarget } = event as MouseEvent
    if (relatedTarget instanceof HTMLElement) ready.push(relatedTarget)
  }
  document.addEventListener(MANGA_READY_PAGE_EVENT, hear)
  // The recorder replies before this returns.
  page.dispatchEvent(
    new CustomEvent(MANGA_READY_PAGES_ASK_EVENT, { detail: String(count), composed: true }),
  )
  document.removeEventListener(MANGA_READY_PAGE_EVENT, hear)
  return ready
}
