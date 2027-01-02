import type { MangaSite } from "@/utils/manga/site"
import { imageAddress, isLoaded } from "./capture"
import { ownSize } from "./page-geometry"
import { picturesForPages } from "./reading-page"
import { writtenPolicy } from "./referrer"

// A reader that has an address for each page may load nothing of the next ones: only their own
// documents tell what they show. Where a rule finds the link to the next page, the site is asked for
// those, before the reader turns to them.

/**
 * From one page asked for to the next. A site may count them, and shut out who asks for many at once:
 * E-Hentai does, and its own reader turns no faster than this.
 */
const MIN_GAP_MS = 1000
const PAGE_TIMEOUT_MS = 15_000
/** Pages kept at hand, for a reader who turns back and forth. */
const MAX_KEPT = 24

interface SitePage {
  /** The pictures on it that may be the page, each in an `<img>` of our own. */
  images: HTMLImageElement[]
  /** Where its link to the next page leads: on the last page that may be itself. */
  next: string | null
}

/** Where the link to the next page leads in the document `page` of `address`, on the same site. */
function nextAddress(page: Document, address: string, { nextPage }: MangaSite): string | null {
  const link = nextPage && page.querySelector(nextPage)?.getAttribute("href")
  if (!link || !URL.canParse(link, address)) return null
  const { origin, href } = new URL(link, address)
  return origin === window.location.origin ? href : null
}

function fileName(image: HTMLImageElement): string {
  return new URL(imageAddress(image)!).pathname.split("/").at(-1)!
}

function isSameFile(one: HTMLImageElement, other: HTMLImageElement): boolean {
  if (!isLoaded(one) || !isLoaded(other)) return false
  const [size, otherSize] = [ownSize(one), ownSize(other)]
  return (
    size.width === otherSize.width &&
    size.height === otherSize.height &&
    fileName(one) === fileName(other)
  )
}

/** The pages after the one on screen, of a site whose rule has a `nextPage`. */
export class NextPages {
  private readonly pages = new Map<string, SitePage>()
  /** The reader came to a page that was found ahead: they turn without loading a new document. */
  private turnsInPlace = false
  private isAsking = false
  private watching = new AbortController()

  /** `onCome`: a picture has loaded, or the site may be asked for another page. */
  constructor(private readonly onCome: () => void) {}

  stop() {
    this.watching.abort()
    this.watching = new AbortController()
    this.isAsking = false
    this.turnsInPlace = false
    this.pages.clear()
  }

  /**
   * The pictures of the pages after the one that shows `shown`, the next one first, as far as the
   * site has given them. It is asked for one more until they make up `pages` of the allowance; but
   * for no more than the next one before the reader has turned in place. In a new document all of
   * them would have to be asked for again, and what they took of the rate would keep the page the
   * reader turned to waiting.
   */
  after(shown: HTMLImageElement, site: MangaSite, pages: number): HTMLImageElement[] {
    this.turnsInPlace ||= this.find(shown, site) !== null
    const most = this.turnsInPlace ? pages : 1
    const images: HTMLImageElement[] = []
    const oneMore = { width: 0, height: 0 }
    const areEnough = () =>
      picturesForPages([...images.map(ownSize), oneMore], pages, ownSize(shown)) <= images.length
    let address = nextAddress(document, window.location.href, site)
    for (let count = 0; address && count < most && !areEnough(); count++) {
      const page = this.pages.get(address)
      if (!page) {
        void this.ask(address, site)
        break
      }
      const isLast = page.next === address
      if (isLast && page.images.some((image) => isSameFile(image, shown))) break
      images.push(...page.images)
      address = isLast ? null : page.next
    }
    return images
  }

  /**
   * The `<img>` of ours that has the same file as `shown`, found ahead of the reader: the site may
   * give a page's picture another address each time it is asked for the page.
   */
  find(shown: HTMLImageElement, site: MangaSite): HTMLImageElement | null {
    // The address in the bar may be the next page's already, with this one still shown. The link is
    // the shown page's own.
    const next = nextAddress(document, window.location.href, site)
    if (!next) return null
    const same = [...this.pages.values()]
      .filter((page) => page.next === next)
      .flatMap((page) => page.images)
      .filter((image) => isSameFile(image, shown))
    return same.length === 1 ? same[0]! : null
  }

  /** One page at a time. One that doesn't come isn't asked for again: the reader's turn will. */
  private async ask(address: string, site: MangaSite) {
    if (this.isAsking) return
    this.isAsking = true
    const { signal } = this.watching
    const gap = new Promise((resolve) => setTimeout(resolve, MIN_GAP_MS))
    const page = await this.read(address, site, signal).catch(() => ({ images: [], next: null }))
    if (signal.aborted) return
    this.pages.set(address, page)
    if (this.pages.size > MAX_KEPT) this.pages.delete(this.pages.keys().next().value!)
    await gap
    if (signal.aborted) return
    this.isAsking = false
    this.onCome()
  }

  private async read(address: string, site: MangaSite, signal: AbortSignal): Promise<SitePage> {
    const response = await fetch(address, {
      credentials: "include",
      signal: AbortSignal.any([signal, AbortSignal.timeout(PAGE_TIMEOUT_MS)]),
    })
    const page = new DOMParser().parseFromString(await response.text(), "text/html")
    const pictures = [...page.querySelectorAll(site.imageSelector)].flatMap((element) =>
      element.matches("img") ? [element] : [...element.querySelectorAll("img")],
    )
    return {
      images: [...new Set(pictures)].flatMap((picture) => this.load(picture, address, signal)),
      next: nextAddress(page, address, site),
    }
  }

  /** The picture of an `<img>` in another document, which itself loads nothing. */
  private load(picture: HTMLImageElement, address: string, signal: AbortSignal) {
    const source = picture.getAttribute("src")
    if (!source || !URL.canParse(source, address)) return []
    const image = new Image()
    image.referrerPolicy = writtenPolicy(picture)
    image.addEventListener("load", this.onCome, { signal })
    image.src = new URL(source, address).href
    return [image]
  }
}
