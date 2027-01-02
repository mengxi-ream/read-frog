import type { PictureLook } from "../manga/page-geometry"
import { imageAddress } from "../manga/capture"

/** `object-fit` in place of the `background-size` that does the same. Any other stretches. */
const FITS: Partial<Record<string, string>> = { cover: "cover", contain: "contain", auto: "none" }

/**
 * What the reader sees a picture on. react-native-web, which X's pages are made with, draws every
 * picture as a background, and lays a see-through `<img>` of it beside that for right-clicks and
 * screen readers.
 */
export function seenOn(image: HTMLImageElement): PictureLook {
  const own = getComputedStyle(image)
  if (own.opacity === "0") {
    const background = `url("${imageAddress(image)}")`
    for (const element of [image.previousElementSibling, image.nextElementSibling]) {
      if (!(element instanceof HTMLElement)) continue
      const style = getComputedStyle(element)
      if (!style.backgroundImage.includes(background)) continue
      const objectFit = FITS[style.backgroundSize] ?? "fill"
      return { element, style, objectFit, objectPosition: style.backgroundPosition }
    }
  }
  const { objectFit, objectPosition } = own
  return { element: image, style: own, objectFit, objectPosition }
}
