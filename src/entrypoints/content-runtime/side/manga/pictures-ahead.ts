import type { Size } from "./page-geometry"
import { ownSize } from "./page-geometry"

// A reader that shows one page at a time holds no more than that one in the document, or keeps the
// others hidden there. Many have the pictures of the next pages loaded all the same, so that a turn
// shows them at once: with `new Image()`, which only the browser's list of what the page has loaded
// tells of. The numbers in the files' names say which comes next.

const PICTURE_FILE = /\.(?:avif|gif|jpe?g|png|webp)$/i
/**
 * The names of what signs an address, which may be another one each time the site asks for the same
 * picture. A value by any other name, or a short one, may be all that tells two pictures apart, such
 * as a chapter's number: left out, a page would show the translation of another.
 */
const SIGNATURE =
  /^(?:key|token|sig|sign|signature|expires|auth_key|policy|key-pair-id|x-(?:amz|goog)-.+)$/i
const SIGNATURE_LENGTH = 10
/** Pictures kept at hand, for a reader who turns back and forth. */
const MAX_HELD = 24
/**
 * How many files are looked at for one page at a time: the likeliest, and of those the ones loaded
 * last. Hundreds may have its number and be none, such as tiles, or the thumbnails of another
 * chapter.
 */
const MAX_TRIED = 24

interface PictureName {
  /** Where the file is, on any of the servers a site numbers. */
  folder: string
  /** The file's name with its numbers left out, and those. */
  words: string
  numbers: string[]
  /** The same for every address of one picture. */
  id: string
}

/** Reads the address in a picture's key (`pageKey`); null without one. */
function addressIn(key: string | null) {
  const address = key?.match(/^img:(https?:\S+)$/)?.[1]
  if (!address) return null
  try {
    const { hostname, pathname, searchParams } = new URL(address)
    const path = decodeURIComponent(pathname)
    const at = path.lastIndexOf("/") + 1
    const server = hostname.replace(/\d+/g, "#")
    return {
      server,
      folder: server + path.slice(0, at),
      file: path.slice(at).replace(PICTURE_FILE, ""),
      type: path.match(PICTURE_FILE)?.[0],
      searchParams,
    }
  } catch {
    return null
  }
}

/** Reads the name in a picture's key; null without an address, or a number in it. */
function nameOf(key: string | null): PictureName | null {
  const address = addressIn(key)
  const numbers = address?.file.match(/\d+/g)
  if (!address || !numbers) return null
  const { folder, file, searchParams } = address
  const query = [...searchParams].filter(
    ([parameter, value]) => value.length < SIGNATURE_LENGTH || !SIGNATURE.test(parameter),
  )
  return {
    folder,
    words: file.replace(/\d+/g, "#"),
    numbers,
    id: JSON.stringify([folder, file, query]),
  }
}

/** Which of the numbers in two names differ, by their place in the name. */
function differences(from: PictureName, to: PictureName): number[] {
  return from.numbers.flatMap((number, place) => (number === to.numbers[place] ? [] : [place]))
}

function pagesBetween(from: PictureName, to: PictureName): number | null {
  if (from.folder !== to.folder || from.words !== to.words) return null
  const [at] = differences(from, to)
  return at === undefined ? 0 : Number(to.numbers[at]) - Number(from.numbers[at])
}

/** Tells the picture of `key` by its file, however its address is signed; else it is the key. */
export function pictureId(key: string): string {
  return nameOf(key)?.id ?? key
}

/**
 * How many pages the picture of `other` comes after that of `key`, by the numbers in their names:
 * below zero when it comes before, null when the names don't tell. They are of two chapters then, or
 * of one that names its pages with hashes, or has each in a folder of its own.
 */
export function pagesAfter(key: string | null, other: string | null): number | null {
  const [from, to] = [nameOf(key), nameOf(other)]
  return from && to && pagesBetween(from, to)
}

/** Whether the files of two pictures lie in one folder, as most sites have those of a chapter. */
export function areTogether(key: string | null, other: string | null): boolean {
  const folder = addressIn(key)?.folder
  return folder !== undefined && folder === addressIn(other)?.folder
}

/**
 * Whether the addresses of two pictures are made alike, be they in one folder or not: of one server,
 * as deep in it, and with the same type of file and the same parameters.
 */
export function areAlike(key: string | null, other: string | null): boolean {
  const [one, two] = [key, other].map((name) => {
    const address = addressIn(name)
    if (!address) return null
    const { server, folder, type, searchParams } = address
    // Firefox gives a content script no iterator for `searchParams.keys()`.
    const parameters = [...searchParams].map(([parameter]) => parameter)
    return JSON.stringify([server, folder.split("/").length, type, parameters])
  })
  return one !== null && one === two
}

/** The pictures the site has loaded, in the document or out of it. */
export class LoadedPictures {
  private readonly names = new Map<string, PictureName>()
  /** By address, for as long as the site is watched: zero where no picture came. */
  private readonly sizes = new Map<string, Size>()
  private readonly held = new Map<string, HTMLImageElement>()
  private shown: PictureName | null = null
  /** Which number in the names counts the pages, by its place: null before a turn has told. */
  private pageNumber: number | null = null
  private observer: PerformanceObserver | null = null
  private watching = new AbortController()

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
    this.watching = new AbortController()
    this.observer.observe({ type: "resource", buffered: true })
  }

  stop() {
    this.observer?.disconnect()
    this.observer = null
    this.watching.abort()
    this.names.clear()
    this.sizes.clear()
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
   * of a thumbnail too, the likeliest that `fits` takes, and of those the one loaded last. `beside` is
   * the page it comes after.
   */
  after(
    key: string | null,
    pages: number,
    beside: HTMLImageElement,
    fits: (address: string, size: Size) => boolean,
  ): HTMLImageElement | null {
    const from = nameOf(key)
    if (!from) return null
    this.noteTurn(from)
    const isRight = (address: string, size: Size) => size.width > 0 && fits(address, size)
    const addresses = [...this.names]
      .filter(([, name]) => pagesBetween(from, name) === pages)
      // The last here is tried first.
      .toSorted(([, one], [, other]) => this.likeness(from, one) - this.likeness(from, other))
      .map(([other]) => other.slice("img:".length))
    for (const address of addresses.slice(-MAX_TRIED).toReversed()) {
      const known = this.sizes.get(address)
      if (known && !isRight(address, known)) continue
      const image = this.hold(address, beside.referrerPolicy)
      if (!image.complete) return null
      const size = ownSize(image)
      this.sizes.set(address, size)
      if (isRight(address, size)) return image
      // Held, it would push out a page that is.
      this.held.delete(address)
    }
    return null
  }

  private noteTurn(to: PictureName) {
    const from = this.shown
    this.shown = to
    if (!from || pagesBetween(from, to) === null) {
      this.pageNumber = null
      return
    }
    const changed = differences(from, to)
    // Where two did, as from 1-20.jpg to 2-1.jpg, the chapter may be another too.
    if (changed.length === 1) this.pageNumber = changed[0]!
  }

  /**
   * The higher, the likelier `to` is of the same chapter as `from`. After 1-7.jpg may come 1-8.jpg or
   * 2-7.jpg: the reader's turns tell which number is the page's. Before the first turn it is taken to
   * be the later one, as in most names.
   */
  private likeness(from: PictureName, to: PictureName): number {
    const [first = 0, ...others] = differences(from, to)
    const isSameChapter = first === this.pageNumber && others.length === 0
    return isSameChapter ? from.numbers.length : first
  }

  /** The browser has the file: an `<img>` of our own only tells how large the picture is. */
  private hold(address: string, referrerPolicy: string): HTMLImageElement {
    const image = this.held.get(address) ?? this.load(address, referrerPolicy)
    // To the end of the line: the one at its head is let go of.
    this.held.delete(address)
    this.held.set(address, image)
    if (this.held.size > MAX_HELD) this.held.delete(this.held.keys().next().value!)
    return image
  }

  private load(address: string, referrerPolicy: string): HTMLImageElement {
    const image = new Image()
    image.referrerPolicy = referrerPolicy
    const { signal } = this.watching
    image.addEventListener("load", this.onCome, { signal })
    image.addEventListener("error", this.onCome, { signal })
    image.src = address
    return image
  }
}
