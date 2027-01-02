import type { Size } from "./page-geometry"
import { ownSize } from "./page-geometry"
import { writtenPolicy } from "./referrer"

// A reader that shows one page at a time holds no more than that one in the document, or keeps the
// others hidden there. Many have the pictures of the next pages loaded all the same, so that a turn
// shows them at once: with `new Image()`, which only the browser's list of what the page has loaded
// tells of. The numbers in the files' names say which comes next. On a site whose rule has
// `loadsInOrder`, the order in which it asked for the files does.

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
/** What a site asks for within this of a page, it asks for together with it. */
const ONE_MOMENT_MS = 100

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

/** Whether a picture's key has the address of a file, and not of what its reader made in the page. */
export function hasAddress(key: string): boolean {
  return /^img:https?:/.test(key)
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

/**
 * Whether two addresses, or keys, are of files that a site names alike: the one part that differs is
 * of the picture, be it the name of the file or of the folder it is in.
 */
export function differInOnePart(one: string, other: string): boolean {
  const [parts, others] = [one, other].map((address) => address.split(/[?#]/)[0]!.split("/"))
  return (
    parts!.length === others!.length &&
    parts!.filter((part, place) => part !== others![place]).length === 1
  )
}

/** The pictures the site has loaded, in the document or out of it. */
export class LoadedPictures {
  private readonly names = new Map<string, PictureName>()
  /** When the site first asked for each of its pictures, by address. */
  private readonly asked = new Map<string, number>()
  /** When the reader first came to each of its pages, by address, where `loadsInOrder`. */
  private readonly passed = new Map<string, number>()
  /** By address, for as long as the site is watched: zero where no picture came. */
  private readonly sizes = new Map<string, Size>()
  private readonly held = new Map<string, HTMLImageElement>()
  private shown: PictureName | null = null
  /** Which number in the names counts the pages, by its place: null before a turn has told. */
  private pageNumber: number | null = null
  private loadsInOrder = false
  private observer: PerformanceObserver | null = null
  private watching = new AbortController()

  /** `onCome`: a picture that may be a page has loaded, or its size is known. */
  constructor(private readonly onCome: () => void) {}

  /** `loadsInOrder`: the site's pictures are looked for by `inOrder`. */
  watch(loadsInOrder = false) {
    this.loadsInOrder = loadsInOrder
    if (this.observer) return
    // The browser's own list ends at 250 entries, and the site may empty it.
    this.observer = new PerformanceObserver((list) => {
      const known = this.count()
      for (const entry of list.getEntries()) this.add(entry as PerformanceResourceTiming)
      if (this.count() > known) this.onCome()
    })
    this.watching = new AbortController()
    this.observer.observe({ type: "resource", buffered: true })
  }

  stop() {
    this.observer?.disconnect()
    this.observer = null
    this.watching.abort()
    this.names.clear()
    this.asked.clear()
    this.passed.clear()
    this.sizes.clear()
    this.held.clear()
  }

  /** How many pictures there are that may be found. */
  private count(): number {
    return this.loadsInOrder ? this.asked.size : this.names.size
  }

  private add({ name: address, initiatorType, startTime }: PerformanceResourceTiming) {
    const [path] = address.split(/[?#]/)
    if (initiatorType !== "img" && !PICTURE_FILE.test(path!)) return
    // Safari lists what `hold` loads too, later than the site did.
    if (!this.asked.has(address)) this.asked.set(address, startTime)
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
    const addresses = [...this.names]
      .filter(([, name]) => pagesBetween(from, name) === pages)
      // The last here is tried first.
      .toSorted(([, one], [, other]) => this.likeness(from, one) - this.likeness(from, other))
      .map(([other]) => other.slice("img:".length))
    for (const address of addresses.slice(-MAX_TRIED).toReversed()) {
      const image = this.look(address, beside, fits)
      if (image !== null) return image === "loading" ? null : image
    }
    return null
  }

  /**
   * The reader came to the picture of `key`. `inOrder` goes by that where the times the site asked at
   * don't tell what comes next: of those it asked for at one moment, and where the reader had jumped.
   */
  pass(key: string | null) {
    if (!key || !this.loadsInOrder) return
    const address = key.slice("img:".length)
    if (!this.passed.has(address)) this.passed.set(address, performance.now())
  }

  /**
   * The next `count` pictures after those of `keys`, as far as they are there, of a site that asks for
   * its pages in their order. What it asked for before those is left out: the reader has passed it, or
   * jumped away from it. So is what it asked for where they had jumped to, and came back from. What it
   * asks for at one moment, as its first few, may be in another order.
   */
  inOrder(
    keys: readonly string[],
    count: number,
    beside: HTMLImageElement,
    fits: (address: string, size: Size) => boolean,
  ): HTMLImageElement[] {
    const last = keys
      .map((key) => key.slice("img:".length))
      .toSorted((one, other) => this.askedAt(one) - this.askedAt(other))
      .at(-1)
    if (last === undefined || !this.asked.has(last)) return []
    const since = this.askedAt(last)
    const jumps = this.jumpsBefore(last)
    const later = [...this.asked]
      .filter(([address, at]) => at > since || (at === since && !this.passed.has(address)))
      .filter(([, at]) => !jumps.some(({ from, to }) => from <= at && at <= to))
      .filter(([address]) => differInOnePart(address, last))
      .toSorted(([, one], [, other]) => one - other)
    const found: HTMLImageElement[] = []
    for (const [address] of later) {
      if (found.length === count) break
      const image = this.look(address, beside, fits)
      if (image === "loading") break
      if (image) found.push(image)
    }
    return found
  }

  private askedAt(address: string): number {
    return this.asked.get(address) ?? Number.NEGATIVE_INFINITY
  }

  /**
   * From when till when the site asked for pages further on, for each time that the reader had jumped
   * there, and may have read on, before they first came to `page`. It asks for the page they jump to
   * and those beside it at one moment. Where it has asked for more by the time they come to one, they
   * only turned the pages faster than each is noticed here.
   */
  private jumpsBefore(page: string): { from: number; to: number }[] {
    const since = this.askedAt(page)
    const times = [...this.asked.values()]
    const jumps: { from: number; to: number }[] = []
    let jump: { from: number; to: number } | null = null
    for (const [address, cameAt] of this.passed) {
      if (address === page) break
      const at = this.askedAt(address)
      if (at - since <= ONE_MOMENT_MS) {
        jump = null
      } else if (jump) {
        jump.to = cameAt
      } else if (!times.some((other) => other - at > ONE_MOMENT_MS && other <= cameAt)) {
        jump = { from: at - ONE_MOMENT_MS, to: Math.max(cameAt, at + ONE_MOMENT_MS) }
        jumps.push(jump)
      }
    }
    return jumps
  }

  /** The picture at `address`, once it is there: null if `fits` doesn't take it. */
  private look(
    address: string,
    beside: HTMLImageElement,
    fits: (address: string, size: Size) => boolean,
  ): HTMLImageElement | "loading" | null {
    const isRight = (size: Size) => size.width > 0 && fits(address, size)
    const known = this.sizes.get(address)
    if (known && !isRight(known)) return null
    const image = this.hold(address, writtenPolicy(beside))
    if (!image.complete) return "loading"
    const size = ownSize(image)
    this.sizes.set(address, size)
    if (isRight(size)) return image
    // Held, it would push out a page that is.
    this.held.delete(address)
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
