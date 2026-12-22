import type { MangaPageView } from "../controller"
import {
  IconAlertTriangle,
  IconClock,
  IconEye,
  IconLoader2,
  IconRefresh,
  IconX,
} from "@tabler/icons-react"
import { useEffect, useLayoutEffect, useState } from "react"
import { createPortal } from "react-dom"
import { useTheme } from "@/components/providers/theme-provider"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { applyTheme } from "@/utils/theme"
import { shadowWrapper } from "../../main"
import { getMangaController } from "../controller"
import { useMangaSnapshot } from "./use-manga"

const TOOLBAR_BUTTON =
  "flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 px-2 text-[13px] outline-none hover:bg-muted focus-visible:bg-muted"

/** Events that would reach the site's own handlers (turning the page on a click) past the bar. */
const CONTAINED_EVENTS = [
  "click",
  "dblclick",
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "touchstart",
  "touchend",
  "contextmenu",
  "keydown",
  "keyup",
] as const

/** Each page's bar, in its overlay, over the page's top right corner. */
export function MangaPageBars() {
  const { pages } = useMangaSnapshot()
  return pages.map((page) => <PageBarPortal key={page.id} page={page} />)
}

function PageBarPortal({ page }: { page: MangaPageView }) {
  const { theme } = useTheme()
  const slot = page.slot
  useLayoutEffect(() => applyTheme(slot, theme), [slot, theme])
  useEffect(() => {
    // The overlay sits in <body>: without this, a click on the bar would bubble to the site.
    const host = (slot.getRootNode() as ShadowRoot).host
    const stop = (event: Event) => event.stopPropagation()
    for (const type of CONTAINED_EVENTS) host?.addEventListener(type, stop)
    return () => {
      for (const type of CONTAINED_EVENTS) host?.removeEventListener(type, stop)
    }
  }, [slot])
  return createPortal(<PageBar page={page} />, slot)
}

function ToolbarDivider() {
  return <div className="w-px shrink-0 self-stretch bg-border" />
}

function CloseButton({ id, label }: { id: string; label: string }) {
  return (
    <>
      <ToolbarDivider />
      <button
        type="button"
        aria-label={label}
        className={TOOLBAR_BUTTON}
        onClick={() => getMangaController().dismiss(id)}
      >
        <IconX className="size-4" />
      </button>
    </>
  )
}

function useSecondsUntil(at: number | null) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (at === null) return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [at])
  return at === null ? 0 : Math.max(1, Math.ceil((at - now) / 1000))
}

function PageBar({ page }: { page: MangaPageView }) {
  const controller = getMangaController()
  const seconds = useSecondsUntil(page.status === "queued" ? page.startsAt : null)
  return (
    <div
      data-testid="manga-page-bar"
      data-status={page.status}
      className={cn(
        "pointer-events-auto transition-opacity duration-300",
        !page.barOut && "opacity-0 focus-within:opacity-100",
      )}
    >
      <div data-slot="selection-toolbar-surface" className="relative">
        <div
          aria-hidden
          className="absolute inset-0 rounded-lg border border-border/50 bg-popover shadow-md"
        />
        <div className="relative flex items-center overflow-hidden rounded-lg text-popover-foreground">
          {page.status === "working" && (
            <>
              <span
                role="status"
                className={cn(TOOLBAR_BUTTON, "cursor-progress pr-2.5 hover:bg-transparent")}
              >
                <IconLoader2 className="size-4 animate-spin" />
                {i18n.t("manga.bar.working")}
              </span>
              <CloseButton id={page.id} label={i18n.t("manga.bar.cancel")} />
            </>
          )}
          {page.status === "queued" && (
            <>
              <span
                role="status"
                className={cn(
                  TOOLBAR_BUTTON,
                  "cursor-default pr-2.5 text-muted-foreground hover:bg-transparent",
                )}
              >
                <IconClock className="size-4" />
                {i18n.t("manga.bar.queued", [seconds])}
              </span>
              <CloseButton id={page.id} label={i18n.t("manga.bar.cancel")} />
            </>
          )}
          {page.status === "failed" && (
            <>
              <span
                role="status"
                className={cn(TOOLBAR_BUTTON, "cursor-default pr-2 hover:bg-transparent")}
              >
                <IconAlertTriangle className="size-4 text-destructive" />
                {i18n.t("manga.bar.failed")}
              </span>
              <ToolbarDivider />
              <button
                type="button"
                className={cn(TOOLBAR_BUTTON, "pr-2.5")}
                onClick={() => controller.retry(page.id)}
              >
                <IconRefresh className="size-4" />
                {i18n.t("manga.bar.retry")}
              </button>
              <CloseButton id={page.id} label={i18n.t("manga.bar.close")} />
            </>
          )}
          {page.status === "done" && (
            <>
              <PeekButton page={page} />
              <CloseButton id={page.id} label={i18n.t("manga.bar.restore")} />
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** Held down, by pointer or by Space or Enter, the page shows the site's own picture. */
function PeekButton({ page }: { page: MangaPageView }) {
  const controller = getMangaController()
  const peek = (on: boolean) => controller.peek(page.id, on)
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={i18n.t("manga.bar.holdToPeek")}
            aria-pressed={page.peeking}
            className={cn(TOOLBAR_BUTTON, page.peeking && "bg-muted")}
            onPointerDown={(event) => {
              if (event.button !== 0) return
              event.currentTarget.setPointerCapture(event.pointerId)
              peek(true)
            }}
            onPointerUp={() => peek(false)}
            onPointerCancel={() => peek(false)}
            onLostPointerCapture={() => peek(false)}
            onKeyDown={(event) => {
              if ((event.key === " " || event.key === "Enter") && !event.repeat) {
                event.preventDefault()
                peek(true)
              }
            }}
            onKeyUp={(event) => {
              if (event.key === " " || event.key === "Enter") peek(false)
            }}
            onBlur={() => peek(false)}
            onContextMenu={(event) => event.preventDefault()}
          />
        }
      >
        <IconEye className="size-4.5" />
      </TooltipTrigger>
      <TooltipContent
        container={shadowWrapper ?? document.body}
        side="bottom"
        sideOffset={6}
        className="notranslate pointer-events-none whitespace-nowrap"
        positionerClassName="pointer-events-none"
      >
        {i18n.t("manga.bar.holdToPeek")}
      </TooltipContent>
    </Tooltip>
  )
}
