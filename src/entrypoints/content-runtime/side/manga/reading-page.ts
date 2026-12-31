import type { MangaPageElement, Size } from "./page-geometry"
import { mangaPageCount } from "@read-frog/api-contract"

// A site's rules say where the pages of a chapter are, and on many sites the covers in its
// lists and on a series' own page are found the same way. This is what tells them apart.

/** A one-page reader's page is a link too, to the next one or back. More of them are covers. */
const MOST_LINKS_OF_PAGES = 2
const PICTURE_FILE = /\.(?:avif|gif|jpe?g|png|webp)$/i

/** The page a picture leads to, if it is a link: not for one to its own file, or to this page. */
export function linkedPage(picture: MangaPageElement): string | null {
  const link = picture.closest<HTMLAnchorElement>("a[href]")
  if (!link || !/^https?:$/.test(link.protocol) || PICTURE_FILE.test(link.pathname)) return null
  const [address] = link.href.split("#")
  return address === window.location.href.split("#")[0] ? null : address!
}

/**
 * Leaves out the covers: pictures that lead to many places, and a linked one that isn't as large
 * as a page (`isPageSize`), such as the one of a list that grows as the pointer rests on it. And
 * the banners, which some sites put among a chapter's pages: links, where the pages are in none.
 */
export function withoutCovers(
  pictures: Set<MangaPageElement>,
  isPageSize: (picture: MangaPageElement) => boolean,
): Set<MangaPageElement> {
  const links = new Map<MangaPageElement, string>()
  for (const picture of pictures) {
    const link = linkedPage(picture)
    if (link) links.set(picture, link)
  }
  if (links.size === 0) return pictures
  const areCovers = new Set(links.values()).size > MOST_LINKS_OF_PAGES
  const areBanners = [...pictures].some(
    (picture) => !picture.closest("a[href]") && isPageSize(picture),
  )
  return new Set(
    [...pictures].filter(
      (picture) => !links.has(picture) || (!areCovers && !areBanners && isPageSize(picture)),
    ),
  )
}

/** Whether a picture is shown large enough to be read, which a series' cover seldom is. */
export function isReadingSize(picture: MangaPageElement): boolean {
  const { width, height } = picture.getBoundingClientRect()
  // One of two pages side by side has less than half the window: a scroll bar takes room too.
  return width >= Math.min(480, window.innerWidth * 0.48) || height >= window.innerHeight * 0.7
}

/**
 * Whether a picture of size `shown` can come after a page of size `page` in the same reader: as
 * large, or as wide (a strip of the same column, however short), or one page where two were side
 * by side. As high isn't enough: next to a short strip, a series' cover is high.
 */
export function isNextPageSize(shown: Size, page: Size): boolean {
  const across = shown.width / page.width
  const down = shown.height / page.height
  const isAbout = (part: number, whole: number) => Math.abs(part / whole - 1) <= 0.1
  return (
    (across >= 0.9 && down >= 0.9) ||
    isAbout(across, 1) ||
    (isAbout(across, 0.5) && isAbout(down, 1))
  )
}

/**
 * Whether a file of size `next` can be the page after one of size `page`, and is no thumbnail or
 * banner. Scans of one chapter differ in size, and sites make a spread as high as a page, as wide as
 * one, or as wide as one is high.
 */
export function isPageFile(next: Size, page: Size): boolean {
  const across = next.width / page.width
  const down = next.height / page.height
  return (across >= 0.4 && down >= 0.6) || (across >= 0.9 && down >= 0.3)
}

/**
 * How many of the next pictures, of these own sizes, make up `pages` pages of the allowance. A long
 * strip counts several, and one that goes past `pages` is still taken. One without a size, as
 * before it is loaded, is taken to count as much as the one before it, which is `previous` for the
 * first.
 */
export function picturesForPages(sizes: readonly Size[], pages: number, previous?: Size): number {
  let each = previous?.width ? mangaPageCount(previous.width, previous.height) : 1
  let count = 0
  let taken = 0
  while (taken < sizes.length && count < pages) {
    const size = sizes[taken++]!
    if (size.width) each = mangaPageCount(size.width, size.height)
    count += each
  }
  return taken
}
