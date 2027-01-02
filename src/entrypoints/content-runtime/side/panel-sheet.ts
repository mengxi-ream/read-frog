import { createLogger } from "@/utils/logging/logger"
import { getLocalThemeMode, isDarkMode } from "@/utils/theme"

const log = createLogger("content/panel-sheet")

/** How much of the page stays in sight above the sheet, which a tap there closes. */
const PAGE_STRIP = 90
/** With less of the screen's height left than this, a keyboard has the rest. */
const PAGE_PART_WITHOUT_KEYBOARD = 0.6
const SLIDE_MS = 200

/**
 * Not fixed to the window: Firefox then takes the text cursor in the panel for one out of sight, and
 * scrolls the page by most of a screen at each letter typed.
 */
export const SHEET_HOST_STYLE = ["position: absolute", "left: 0", "top: 0", "transform-origin: 0 0"]

export const SHEET_CSS = `
.shade {
  position: absolute;
  inset: 0;
  background: rgb(0 0 0 / 0.1);
  touch-action: none;
}
.sheet {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: Canvas;
  color-scheme: light dark;
  box-shadow: 0 0 24px rgb(0 0 0 / 0.16);
}
iframe {
  display: block;
  width: 100%;
  border: 0;
  background: inherit;
  color-scheme: light dark;
}
`

interface SheetPlace {
  /** The part of the window on the screen, in the page's pixels. */
  left: number
  top: number
  /** Of the page's zoom, a pinch's or that of a page laid out for a computer. */
  zoom: number
  /** What is on the screen, in the phone's own pixels, as the rest here. */
  width: number
  height: number
  strip: number
  /** Of the page below what the browser says is on the screen. */
  below: number
}

export function readSheetPlace(): SheetPlace {
  const { offsetLeft, offsetTop, scale, width, height } = window.visualViewport!
  const shownWidth = width * scale
  const shownHeight = height * scale
  const isKeyboardUp = shownHeight < window.screen.height * PAGE_PART_WITHOUT_KEYBOARD
  return {
    left: offsetLeft,
    top: offsetTop,
    zoom: scale,
    width: shownWidth,
    height: shownHeight,
    strip: isKeyboardUp || shownWidth > shownHeight ? 0 : PAGE_STRIP,
    below: Math.max(0, (window.innerHeight - offsetTop - height) * scale),
  }
}

/**
 * Lays the side panel out for a phone: up from the bottom of the screen and as wide as it is, over
 * the page. It follows what is on the screen, which the keyboard takes from, and keeps its size
 * whatever the page's zoom. Returns what stops that.
 */
export function layOutSheet({
  host,
  shadow,
  frame,
  slide,
  onTapBeside,
}: {
  host: HTMLElement
  shadow: ShadowRoot
  frame: HTMLIFrameElement
  slide: boolean
  onTapBeside: () => void
}): () => void {
  const shade = document.createElement("div")
  shade.className = "shade"
  // Not as the finger lifts: the click that follows would go to the page, on what is under it.
  shade.addEventListener("click", onTapBeside)
  // Firefox scrolls the page under it whatever its `touch-action`.
  shade.addEventListener("touchmove", (event) => event.preventDefault(), { passive: false })
  const sheet = document.createElement("div")
  sheet.className = "sheet"
  sheet.append(frame)
  shadow.append(shade, sheet)

  // From where the page starts, or `<html>` where the page has placed that itself.
  let hostLeft = 0
  let hostTop = 0
  const place = () => {
    const { left, top, zoom, width, height, strip, below } = readSheetPlace()
    // Takes off the page's own CSS `zoom`, which the host is in otherwise.
    const pageZoom = document.documentElement.currentCSSZoom || 1
    host.style.setProperty("zoom", `${1 / pageZoom}`, "important")
    const now = host.getBoundingClientRect()
    hostLeft += left - now.left
    hostTop += top - now.top
    const styles = {
      left: `${hostLeft}px`,
      top: `${hostTop}px`,
      width: `${width}px`,
      // Edge says less is on the screen than there is with its keyboard up: what is left between
      // the two is the sheet's too, with nothing in it.
      height: `${height + below}px`,
      transform: zoom === 1 ? "none" : `scale(${1 / zoom})`,
    }
    for (const [property, value] of Object.entries(styles)) {
      host.style.setProperty(property, value, "important")
    }
    sheet.style.top = `${strip}px`
    sheet.style.borderRadius = strip > 0 ? "16px 16px 0 0" : "0"
    frame.style.height = `${height - strip}px`
  }
  place()

  // The panel's own background (`--rf-background`), which shows below it and until it loads.
  getLocalThemeMode().then(
    (themeMode) => {
      sheet.style.background = isDarkMode(themeMode) ? "#0a0a0a" : "#fff"
    },
    (error: unknown) => log.warn("Could not read the panel's theme", { error }),
  )

  if (slide) {
    const timing = { duration: SLIDE_MS, easing: "ease-out" }
    sheet.animate([{ transform: "translateY(100%)" }, { transform: "none" }], timing)
    shade.animate([{ opacity: 0 }, { opacity: 1 }], timing)
  }

  const viewport = window.visualViewport!
  viewport.addEventListener("resize", place)
  viewport.addEventListener("scroll", place)
  window.addEventListener("resize", place)
  window.addEventListener("scroll", place)
  return () => {
    viewport.removeEventListener("resize", place)
    viewport.removeEventListener("scroll", place)
    window.removeEventListener("resize", place)
    window.removeEventListener("scroll", place)
  }
}
