import type { ReactNode } from "react"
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

export const TOOLBAR_BUTTON =
  "flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 px-2 text-[13px] outline-none hover:bg-muted focus-visible:bg-muted"

/** Each page's bar, in its overlay, over the page's top right corner. */
export function MangaPageBars() {
  const { pages } = useMangaSnapshot()
  return pages.map((page) => <PageBarPortal key={page.id} page={page} />)
}

function PageBarPortal({ page }: { page: MangaPageView }) {
  const { theme } = useTheme()
  const slot = page.slot
  useLayoutEffect(() => applyTheme(slot, theme), [slot, theme])
  return createPortal(<PageBar page={page} />, slot)
}

export function BarSurface({ children }: { children: ReactNode }) {
  return (
    <div data-slot="selection-toolbar-surface" className="relative">
      <div
        aria-hidden
        className="absolute inset-0 rounded-lg border border-border/50 bg-popover shadow-md"
      />
      <div className="relative flex items-center overflow-hidden rounded-lg text-popover-foreground">
        {children}
      </div>
    </div>
  )
}

export function ToolbarDivider() {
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

function QueuedLabel({ startsAt }: { startsAt: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return i18n.t("manga.bar.queued", [Math.max(1, Math.ceil((startsAt - now) / 1000))])
}

function PageBar({ page }: { page: MangaPageView }) {
  const controller = getMangaController()
  const isResting = page.status === "done" && !page.justDone && !page.peeking
  return (
    <div
      data-testid="manga-page-bar"
      data-status={page.status}
      className={cn(
        "pointer-events-auto transition-opacity duration-300",
        isResting && "opacity-70 focus-within:opacity-100 hover:opacity-100",
        !page.barOut &&
          "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100",
      )}
      // The site keeps the focus: with it here, the keys that turn its pages would do nothing.
      onMouseDown={(event) => event.preventDefault()}
    >
      <BarSurface>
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
              {/* Counted from when it is told, not from when the bar came. */}
              <QueuedLabel key={page.startsAt} startsAt={page.startsAt ?? 0} />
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
              onClick={() =>
                page.needsReload ? window.location.reload() : controller.retry(page.id)
              }
            >
              <IconRefresh className="size-4" />
              {page.needsReload ? i18n.t("errorRecovery.refreshPage") : i18n.t("manga.bar.retry")}
            </button>
            <CloseButton id={page.id} label={i18n.t("manga.bar.close")} />
          </>
        )}
        {page.status === "done" && (
          <>
            <PeekButton peeking={page.peeking} onPeek={(on) => controller.peek(page.id, on)} />
            <CloseButton id={page.id} label={i18n.t("manga.bar.restore")} />
          </>
        )}
      </BarSurface>
    </div>
  )
}

/** Held down, by pointer or by Space or Enter, the page shows the site's own picture. */
export function PeekButton({
  peeking,
  onPeek: peek,
  container = shadowWrapper ?? document.body,
}: {
  peeking: boolean
  onPeek: (on: boolean) => void
  /** What its hint is drawn in. */
  container?: HTMLElement
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={i18n.t("manga.bar.holdToPeek")}
            aria-pressed={peeking}
            className={cn(TOOLBAR_BUTTON, peeking && "bg-muted")}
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
        container={container}
        side="bottom"
        sideOffset={6}
        className="notranslate pointer-events-none whitespace-nowrap"
        positionerClassName="z-2147483647 pointer-events-none"
      >
        {i18n.t("manga.bar.holdToPeek")}
      </TooltipContent>
    </Tooltip>
  )
}
