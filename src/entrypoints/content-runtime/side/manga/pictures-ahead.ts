import { isLoaded } from "./capture"

// A reader that shows one page at a time holds no more than that one in the document, or keeps the
// others hidden there. Many have the pictures of the next pages loaded all the same, so that a turn
// shows them at once: with `new Image()`, which only the browser's list of what the page has loaded
// tells of. The numbers in the files' names say which comes next.

const PICTURE_FILE = /\.(?:avif|gif|jpe?g|png|webp)$/i
/**
 * A value this long in an address is a token, and may be another one each time the site asks for the
 * same picture. A shorter one, such as a chapter's number, may be all that tells two pictures apart.
 */
const TOKEN_LENGTH = 10
/** Pictures kept at hand, for a reader who turns back and forth. */
const MAX_HELD = 24

interface PictureName {
  /** Where the file is, on any of the servers a site numbers. */
  folder: string
  /** The file's name with its numbers left out, and those. */
  words: string
  numbers: string[]
  /** The same for every address of one picture. */
  id: string
}

/** Reads the name in a picture's key (`pageKey`); null without an address, or a number in it. */
function nameOf(key: string | null): PictureName | null {
  const address = key?.match(/^img:(https?:\S+)$/)?.[1]
  if (!address) return null
  let path: string
  let url: URL
  try {
    url = new URL(address)
    path = decodeURIComponent(url.pathname)
  } catch {
    return null
  }
  const at = path.lastIndexOf("/") + 1
  const folder = url.hostname.replace(/\d+/g, "#") + path.slice(0, at)
  const file = path.slice(at).replace(PICTURE_FILE, "")
  const numbers = file.match(/\d+/g)
  if (!numbers) return null
  const query = [...url.searchParams].filter(([, value]) => value.length < TOKEN_LENGTH)
  return {
    folder,
    words: file.replace(/\d+/g, "#"),
    numbers,
    id: JSON.stringify([folder, file, query]),
  }
}

function pagesBetween(from: PictureName, to: PictureName): number | null {
  if (from.folder !== to.folder || from.words !== to.words) return null
  const at = from.numbers.findIndex((number, index) => number !== to.numbers[index])
  return at === -1 ? 0 : Number(to.numbers[at]) - Number(from.numbers[at])
}

/** Tells the picture of `key` by its file, whatever token its address has; else it is the key. */
export function pictureId(key: string): string {
  return nameOf(key)?.id ?? key
}

/**
 * How many pages the picture of `other` comes after that of `key`, by the numbers in their names:
 * below zero when it comes before, null when they aren't pages of one chapter.
 */
export function pagesAfter(key: string | null, other: string | null): number | null {
  const [from, to] = [nameOf(key), nameOf(other)]
  return from && to && pagesBetween(from, to)
}

/** The pictures the site has loaded, in the document or out of it. */
export class LoadedPictures {
  private readonly names = new Map<string, PictureName>()
  private readonly held = new Map<string, HTMLImageElement>()
  private observer: PerformanceObserver | null = null

  /** `onCome`: a picture that may be a page has loaded, or its size is known. */
  constructor(private readonly onCome: () => void) {}

  watch() {
    if (this.observer) return
    // The browser's own list ends at 250 entries, and the site may empty it.
    this.observer = new PerformanceObserver((list) => {
      const known = this.names.size
      for (const entry of list.getEntries()) this.add(entry as PerformanceResourceTiming)
      if (this.names.size > known) this.onCome()
    })
    this.observer.observe({ type: "resource", buffered: true })
  }

  stop() {
    this.observer?.disconnect()
    this.observer = null
    this.names.clear()
    this.held.clear()
  }

  private add({ name: address, initiatorType }: PerformanceResourceTiming) {
    const [path] = address.split(/[?#]/)
    if (initiatorType !== "img" && !PICTURE_FILE.test(path!)) return
    const name = nameOf(`img:${address}`)
    if (name) this.names.set(`img:${address}`, name)
  }

  /**
   * The picture `pages` after that of `key`, once it is there: of several addresses for it, such as
   * of a thumbnail too, the one loaded last that `fits` takes. `beside` is the page it comes after.
   */
  after(
    key: string | null,
    pages: number,
    beside: HTMLImageElement,
    fits: (image: HTMLImageElement) => boolean,
  ): HTMLImageElement | null {
    const from = nameOf(key)
    if (!from) return null
    const addresses = [...this.names]
      .filter(([, name]) => pagesBetween(from, name) === pages)
      .map(([other]) => other.slice("img:".length))
    for (const address of addresses.toReversed()) {
      const image = this.hold(address, beside.referrerPolicy)
      if (!image.complete) return null
      if (isLoaded(image) && fits(image)) return image
    }
    return null
  }

  /** The browser has the file: an `<img>` of our own only tells how large the picture is. */
  private hold(address: string, referrerPolicy: string): HTMLImageElement {
    const held = this.held.get(address)
    if (held) return held
    const image = new Image()
    image.referrerPolicy = referrerPolicy
    image.addEventListener("load", this.onCome)
    image.addEventListener("error", this.onCome)
    image.src = address
    this.held.set(address, image)
    if (this.held.size > MAX_HELD) this.held.delete(this.held.keys().next().value!)
    return image
  }
}
