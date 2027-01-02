import type { MangaCaptureResult } from "./capture"
import type { Size } from "./page-geometry"
import type { MangaPictureAddress, MangaPictureFile } from "@/utils/manga/protocol"
import { sendMessage } from "@/utils/message"
import { isFetchable, pageKey, pictureAddress } from "./capture"
import { areAlike } from "./pictures-ahead"

// Many readers that scroll have a page's picture put in its `<img>` by a script of their own, once
// the reader comes near. Until then it shows a placeholder, or nothing, and one of its attributes
// tells where the picture is: `data-src`, say.

/** A whole address, or a picture's file: no number, and no list of addresses, as in a `srcset`. */
const ADDRESS = /^\s*(?:(?:https?:)?\/\/\S+|\S+\.(?:avif|gif|jpe?g|png|webp)(?:\?\S*)?)\s*$/i

/** The addresses in the attributes of `image`, each with the attribute's name, but for its `src`. */
function addressesIn(image: HTMLImageElement) {
  return [...image.attributes].flatMap(({ name, value }) => {
    if (name === "src" || !ADDRESS.test(value) || !URL.canParse(value, document.baseURI)) return []
    const address = new URL(value, document.baseURI).href
    return isFetchable(address) ? [{ name, address }] : []
  })
}

/**
 * Where the pictures are that the site is still to put in `images`, as far as that can be told.
 * `pages` show theirs: an attribute in which they have the very address they show tells it. One
 * that has another there is of a thumbnail, say, or of a file that the site has yet to decrypt.
 * The first pages may have no such attribute, as they never were to come: until one that has it
 * shows, an address is taken that is made like those of the pages, if it is the only one.
 */
export function lateAddresses(
  images: readonly HTMLImageElement[],
  pages: readonly HTMLImageElement[],
): Map<HTMLImageElement, string> {
  const found = new Map<HTMLImageElement, string>()
  /** By an attribute's name, how many more pages show its address than don't. */
  const agreeing = new Map<string, number>()
  for (const page of pages) {
    const key = pageKey(page)
    for (const { name, address } of addressesIn(page)) {
      agreeing.set(name, (agreeing.get(name) ?? 0) + (key === `img:${address}` ? 1 : -1))
    }
  }
  const isKnown = [...agreeing.values()].some((count) => count > 0)
  for (const image of images) {
    const addresses = addressesIn(image)
      .filter(({ name, address }) =>
        isKnown
          ? (agreeing.get(name) ?? 0) > 0
          : !agreeing.has(name) && pages.some((page) => areAlike(pageKey(page), `img:${address}`)),
      )
      .map(({ address }) => address)
    if (new Set(addresses).size === 1) found.set(image, addresses[0]!)
  }
  return found
}

/**
 * The file of a picture that the site is still to put in its document. The background fetches it,
 * as it does any page's, and it goes to the server as it came. Loaded in the page instead, by an
 * `<img>` of our own, Chrome would load it once more for the site's: it shares no picture that an
 * extension's script asked for, and by the time the site asks, its copy on disk may be out of date.
 */
export class LateFile implements MangaPictureFile {
  /** Empty until the file is here, and its size zero. */
  base64 = ""
  width = 0
  height = 0
  private readonly address: MangaPictureAddress
  private isAsked = false

  /** `place`: the site's `<img>` for it. */
  constructor(address: string, place: HTMLImageElement) {
    this.address = pictureAddress(address, place)
  }

  /**
   * Has it fetched, and keeps it if it is as large as `isPage` has one. Only the first call does,
   * and it is true once that is over, whatever came. Any other is false.
   */
  async fetch(isPage: (size: Size) => boolean): Promise<boolean> {
    if (this.isAsked) return false
    this.isAsked = true
    const answer = await sendMessage("fetchMangaImageBytes", this.address).catch(() => null)
    if (answer && "base64" in answer && isPage(answer)) Object.assign(this, answer)
    return true
  }

  capture(): MangaCaptureResult | null {
    if (!this.base64) return null
    return { kind: "source", method: "address", source: { kind: "bytes", base64: this.base64 } }
  }
}
