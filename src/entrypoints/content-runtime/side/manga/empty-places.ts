import type { MangaPageElement } from "./page-geometry"
import { MANGA_PLACE_HURRY_EVENT } from "@/utils/manga/canvas-protocol"
import { picturesForPages } from "./reading-page"

// A reader that scrolls may have nothing of the pages to come but an empty box for each, as high as
// the page will be, and put the picture in as the window comes near.

/** From this much higher than a page on, a box isn't the page's own: it holds others too. */
const MORE_THAN_A_PAGE = 1.5

/** How a box is made: what a site puts after its pages, to load the next chapter by, is another. */
function makeOf(box: Element): string {
  return [box.tagName, box.className, ...box.getAttributeNames().sort()].join(" ")
}

/** The boxes after the one that holds `page`, `count` at most, as long as they are made like it. */
function placesAfter(page: MangaPageElement, count: number): Element[] {
  const { height } = page.getBoundingClientRect()
  for (let box: Element | null = page; box && box !== document.body; box = box.parentElement) {
    if (box.getBoundingClientRect().height > height * MORE_THAN_A_PAGE) return []
    const make = makeOf(box)
    const { previousElementSibling: before, nextElementSibling: after } = box
    if (![before, after].some((other) => other && makeOf(other) === make)) continue
    const places: Element[] = []
    for (let next = after; next && makeOf(next) === make; next = next.nextElementSibling) {
      if (places.length === count) break
      places.push(next)
    }
    return places
  }
  return []
}

/**
 * Has the site's reader put the pictures in the next places after `page` now, as many as make up
 * `pages` pages of the allowance. The recorder tells it (utils/manga/canvas-recorder.ts), of each
 * place once: where there is none, nothing happens.
 */
export function hurryPlacesAfter(page: MangaPageElement, pages: number) {
  const places = placesAfter(page, pages)
  const sizes = places.map((place) => place.getBoundingClientRect())
  // How much one without a size counts can't be told, nor how much those after it may.
  const unknown = sizes.findIndex(({ width, height }) => width === 0 || height === 0)
  const known = unknown === -1 ? sizes : sizes.slice(0, unknown)
  for (const place of places.slice(0, picturesForPages(known, pages))) {
    // Pages that have no box of their own are each other's next elements: no place to fill.
    if (place.matches("img, canvas") || place.querySelector("img, canvas")) continue
    place.dispatchEvent(new CustomEvent(MANGA_PLACE_HURRY_EVENT, { detail: "", composed: true }))
  }
}
