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
