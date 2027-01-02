import type { PictureLook } from "../manga/page-geometry"
import { imageAddress } from "../manga/capture"

/** `object-fit` for each `background-size` that does the same: no other is followed. */
const FITS: Partial<Record<string, string>> = {
  cover: "cover",
  contain: "contain",
  "100% 100%": "fill",
  auto: "none",
}

/**
 * What the reader sees a picture on. react-native-web, which X's old web app is made with, draws a
 * picture as the background of an element, and lays a see-through `<img>` of it over that for
 * right-clicks and screen readers.
 */
export function seenOn(image: HTMLImageElement): PictureLook {
  const own = getComputedStyle(image)
  const { previousElementSibling: under } = image
  if (own.opacity === "0" && under instanceof HTMLElement) {
    const style = getComputedStyle(under)
    const objectFit = FITS[style.backgroundSize]
    if (objectFit && style.backgroundImage.includes(`url("${imageAddress(image)}")`)) {
      return { element: under, style, objectFit, objectPosition: style.backgroundPosition }
    }
  }
  const { objectFit, objectPosition } = own
  return { element: image, style: own, objectFit, objectPosition }
}
