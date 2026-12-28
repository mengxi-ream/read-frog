import type { MangaPageElement } from "./page-geometry"

// A site's rules say where the pages of a chapter are, and on many sites the covers in its
// lists and on a series' own page are found the same way. This is what tells them apart.

/** A one-page reader's page is a link too, to the next one or back. More of them are covers. */
const MOST_LINKS_OF_PAGES = 2
const PICTURE_FILE = /\.(?:avif|gif|jpe?g|png|webp)$/i

/** The page a picture leads to, if it is a link: not for one to its own file, or to this page. */
function linkedPage(picture: MangaPageElement): string | null {
  const link = picture.closest<HTMLAnchorElement>("a[href]")
  if (!link || !/^https?:$/.test(link.protocol) || PICTURE_FILE.test(link.pathname)) return null
  const [address] = link.href.split("#")
  return address === window.location.href.split("#")[0] ? null : address!
}

/**
 * Leaves out the covers: pictures that lead to many places, and a linked one that isn't as large
 * as a page (`isPageSize`), such as the one of a list that grows as the pointer rests on it.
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
  const areCovers = new Set(links.values()).size > MOST_LINKS_OF_PAGES
  return new Set(
    [...pictures].filter((picture) => !links.has(picture) || (!areCovers && isPageSize(picture))),
  )
}

/** Whether a picture is shown large enough to be read, which a series' cover isn't. */
export function isReadingSize(picture: MangaPageElement): boolean {
  const { width, height } = picture.getBoundingClientRect()
  return width >= Math.min(480, window.innerWidth / 2) || height >= window.innerHeight * 0.7
}
