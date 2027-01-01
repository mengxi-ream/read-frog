import type { ReactNode } from "react"
import type { Original } from "../../original"
import type { MangaPageView } from "../controller"
import {
  IconAlertTriangle,
  IconClock,
  IconEye,
  IconLoader2,
  IconRefresh,
  IconX,
} from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useEffect, useLayoutEffect, useState } from "react"
import { createPortal } from "react-dom"
import { useTheme } from "@/components/providers/theme-provider"
import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getOriginalShortcut } from "@/utils/constants/manga"
import { i18n } from "@/utils/i18n"
import { formatHotkeyParts } from "@/utils/os"
import { isShortcutEmpty } from "@/utils/shortcut"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { cn } from "@/utils/styles/utils"
import { applyTheme } from "@/utils/theme"
import { shadowWrapper } from "../../main"
import { useOriginalShortcut } from "../../original"
import { getMangaController } from "../controller"
import { useMangaSnapshot } from "./use-manga"

export const TOOLBAR_BUTTON =
  "flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 px-2 text-[13px] outline-none hover:bg-muted focus-visible:bg-muted"

/** Each page's bar, in its overlay, over the page's top right corner. */
export function MangaPageBars() {
  const { pages } = useMangaSnapshot()
  useOriginalShortcut(
    pages.some(({ status }) => status === "done"),
    getMangaController().holdOriginals,
  )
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
  const isResting = page.status === "done" && !page.justDone && !page.original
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
            <OriginalButton
              original={page.original}
              onKeep={(keep) => controller.keepOriginal(page.id, keep)}
            />
            <CloseButton id={page.id} label={i18n.t("manga.bar.restore")} />
          </>
        )}
      </BarSurface>
    </div>
  )
}

// Stands in for the keys in the localized text, which draws them as key caps.
const KEYS_MARK = "\uE000"

/** That there is a shortcut too, where there is one: a phone has no keys. */
function ShortcutNote({ original }: { original: Original }) {
  const shortcut = getOriginalShortcut(useAtomValue(configFieldsAtomMap.manga))
  if (isShortcutEmpty(shortcut) || isPhoneOrTabletBrowser()) return null
  const [before, after] = i18n
    .t(original === "kept" ? "manga.bar.holdNextTime" : "manga.bar.orHold", [KEYS_MARK])
    .split(KEYS_MARK)
  return (
    <span>
      {before}
      <KbdGroup className="align-middle">
        {formatHotkeyParts(shortcut).map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
      </KbdGroup>
      {after}
    </span>
  )
}

/** Turns a translated page or picture back to the site's own, and to its translation again. */
export function OriginalButton({
  original,
  onKeep,
  container = shadowWrapper ?? document.body,
}: {
  original: Original
  onKeep: (keep: boolean) => void
  /** What its hint is drawn in. */
  container?: HTMLElement
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        // The hint says how to do it by keyboard next time, to someone who has just clicked.
        closeOnClick={false}
        render={
          <button
            type="button"
            aria-label={i18n.t("manga.bar.original")}
            aria-pressed={original !== null}
            className={cn(
              TOOLBAR_BUTTON,
              original &&
                "bg-accent text-accent-foreground hover:bg-(--rf-accent-hover) focus-visible:bg-(--rf-accent-hover)",
            )}
            onClick={() => onKeep(original !== "kept")}
          />
        }
      >
        <IconEye className="size-4.5" />
      </TooltipTrigger>
      <TooltipContent
        container={container}
        side="bottom"
        sideOffset={6}
        className="notranslate pointer-events-none flex-col items-start gap-1 whitespace-nowrap has-data-[slot=kbd]:pr-3"
        positionerClassName="z-2147483647 pointer-events-none"
      >
        <span>{i18n.t(original === "kept" ? "manga.bar.translation" : "manga.bar.original")}</span>
        <ShortcutNote original={original} />
      </TooltipContent>
    </Tooltip>
  )
}
