import { IconPhoto, IconX } from "@tabler/icons-react"
import { useEffect, useState } from "react"
import { i18n } from "@/utils/i18n"
import { CENTERED_LEFT_OF_IN_PAGE_PANEL } from "@/utils/in-page-panel"
import { cn } from "@/utils/styles/utils"
import { holdersOf, sharedBox } from "../../manga/page-geometry"
import { BarSurface, TOOLBAR_BUTTON, ToolbarDivider } from "../../manga/ui/page-bars"
import { pictureAt, POINTED_MIN_SIZE, translatablePictures } from "../find-picture"

/** Pictures come and go as the page loads. */
const LOOK_AGAIN_MS = 1000

interface Outline {
  left: number
  top: number
  width: number
  height: number
  isPointedAt: boolean
}

/** Whether a picture can be clicked while the site shows `holder`, a dialog or popover, over the page. */
function isReachable(picture: HTMLImageElement, holder: Element): boolean {
  if (holdersOf(picture).has(holder)) return true
  // The page beside a popover stays in use.
  const isPopover = !!(holder as HTMLElement).popover
  return isPopover && !sharedBox([picture.getBoundingClientRect(), holder.getBoundingClientRect()])
}

/**
 * Frames around what can be translated, while the reader picks a picture. `holder`: what the site
 * shows above the page where the hint goes.
 */
export function PickLayer({ holder, onClose }: { holder: Element | null; onClose: () => void }) {
  const [outlines, setOutlines] = useState<readonly Outline[]>([])

  useEffect(() => {
    const stop = new AbortController()
    const findPictures = () =>
      translatablePictures().filter((picture) => !holder || isReachable(picture, holder))
    let pictures = findPictures()
    let pointedAt: HTMLImageElement | null = null
    let frame: number | null = null
    const draw = () => {
      frame = null
      setOutlines(
        pictures.flatMap((picture) => {
          const { left, top, width, height } = picture.getBoundingClientRect()
          const isInWindow =
            top < window.innerHeight &&
            top + height > 0 &&
            left < window.innerWidth &&
            left + width > 0
          return isInWindow ? { left, top, width, height, isPointedAt: picture === pointedAt } : []
        }),
      )
    }
    const schedule = () => {
      frame ??= requestAnimationFrame(draw)
    }
    const options = { capture: true, passive: true, signal: stop.signal }
    window.addEventListener("scroll", schedule, options)
    window.addEventListener("resize", schedule, options)
    window.addEventListener(
      "pointermove",
      ({ clientX, clientY, pointerType }) => {
        if (pointerType === "touch") return
        const picture = pictureAt({ x: clientX, y: clientY }, POINTED_MIN_SIZE)
        if (picture === pointedAt) return
        pointedAt = picture
        schedule()
      },
      options,
    )
    const timer = setInterval(() => {
      pictures = findPictures()
      schedule()
    }, LOOK_AGAIN_MS)
    schedule()
    return () => {
      stop.abort()
      clearInterval(timer)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [holder])

  return (
    <>
      <div aria-hidden className="pointer-events-none fixed inset-0 z-2147483647 overflow-hidden">
        {outlines.map(({ left, top, width, height, isPointedAt }, index) => (
          <div
            // oxlint-disable-next-line react/no-array-index-key -- drawn anew on every change
            key={index}
            className={cn(
              "absolute rounded-sm ring-2 ring-accent/60 ring-inset",
              isPointedAt && "bg-accent/15 ring-3 ring-accent",
            )}
            style={{ left, top, width, height }}
          />
        ))}
      </div>
      <div
        role="status"
        className="notranslate pointer-events-auto fixed top-4 z-2147483647 w-max max-w-[calc(100vw-16px)] -translate-x-1/2"
        style={{ left: CENTERED_LEFT_OF_IN_PAGE_PANEL }}
      >
        <BarSurface>
          <span
            className={cn(
              TOOLBAR_BUTTON,
              "h-9 shrink cursor-default pr-2.5 pl-3 hover:bg-transparent",
            )}
          >
            <IconPhoto className="size-4 shrink-0" />
            {i18n.t("imageTranslation.picking.hint")}
          </span>
          <ToolbarDivider />
          <button
            type="button"
            aria-label={i18n.t("imageTranslation.picking.stop")}
            className={cn(TOOLBAR_BUTTON, "h-9 px-2.5")}
            onClick={onClose}
          >
            <IconX className="size-4" />
          </button>
        </BarSurface>
      </div>
    </>
  )
}
