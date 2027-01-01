import { alphaOf, holdersOf } from "../manga/page-geometry"

/** What the browser paints behind a page that paints nothing there: dark in a dark `color-scheme`. */
function canvasColor(): string {
  const probe = document.createElement("read-frog-probe")
  probe.style.setProperty("color", "Canvas", "important")
  document.documentElement.append(probe)
  const { color } = getComputedStyle(probe)
  probe.remove()
  return color
}

/**
 * The colours that show through a picture's see-through parts, from the top down to the first that
 * lets nothing through. A gradient or a picture behind it is passed over: no one colour is that.
 */
export function colorsBehind(image: HTMLImageElement): string[] {
  const colors: string[] = []
  for (const element of [image, ...holdersOf(image)]) {
    const { backgroundColor } = getComputedStyle(element)
    const alpha = alphaOf(backgroundColor)
    if (alpha > 0) colors.push(backgroundColor)
    if (alpha === 1) return colors
  }
  return [...colors, canvasColor()]
}

/** Two colours less than this apart in red, green and blue pass for the same behind a picture. */
const NEAR = 32

/** What colours come to, the first on top, in red, green and blue. */
function blend(colors: readonly string[]): Uint8ClampedArray {
  const context = new OffscreenCanvas(1, 1).getContext("2d")!
  for (const color of colors.toReversed()) {
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
  }
  return context.getImageData(0, 0, 1, 1).data
}

/**
 * Whether a translation of a picture on `before` goes on `now` as well: a card's colour changes
 * while the pointer is on it, and a picture sent on another colour is charged as another one.
 */
export function isNear(before: readonly string[], now: readonly string[]): boolean {
  if (before.join() === now.join()) return true
  const blended = blend(now)
  return blend(before).every((value, at) => Math.abs(value - blended[at]!) < NEAR)
}
