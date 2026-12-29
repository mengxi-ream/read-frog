import type { FloatingButtonSide } from "@/types/config/floating-button"
import { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import { IconX } from "@tabler/icons-react"
import { useEffect } from "react"
import { MangaIcon } from "@/components/icons/manga-icon"
import { Button } from "@/components/ui/base-ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { FloatingButtonTooltip } from "../../components/floating-button/components/floating-button-tooltip"
import { shadowWrapper } from "../../main"
import { getMangaController } from "../controller"
import { useMangaSnapshot } from "./use-manga"

/** Clear of the column's own × and lock, which stand between the tab and this button's label. */
const LABEL_OFFSET_PX = 30

/**
 * Manga translation's button, in the frog's tab on a manga site's reading pages, above the frog:
 * its icon is a line in the accent while off, and stands on a disc of the accent while on.
 */
export function MangaButton({ side }: { side: FloatingButtonSide }) {
  const controller = getMangaController()
  const { available, enabled, starting, hint } = useMangaSnapshot()

  useEffect(() => {
    controller.setButtonMounted(true)
    return () => controller.setButtonMounted(false)
  }, [controller])

  if (!available) return null

  const label = enabled ? i18n.t("manga.button.on") : i18n.t("manga.button.translate")
  const button = (
    <button
      type="button"
      aria-label={label}
      aria-pressed={enabled}
      aria-busy={starting || undefined}
      data-testid="manga-button"
      className={cn(
        "group/manga flex h-10 cursor-pointer items-center outline-none",
        side === "right" ? "justify-start pl-1" : "justify-end pr-1",
      )}
      // The site keeps the focus: with it here, Space would turn manga off instead of reading on.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => controller.onButtonClick()}
    />
  )
  const icon = (
    <span
      className={cn(
        "flex size-8 items-center justify-center rounded-full transition-[background-color,color] duration-300 group-focus-visible/manga:ring-3 group-focus-visible/manga:ring-ring/50",
        enabled
          ? "bg-accent text-accent-foreground group-hover/manga:bg-(--rf-accent-hover)"
          : "text-accent-stroke group-hover/manga:bg-neutral-100 dark:group-hover/manga:bg-neutral-800",
        hint && "bg-accent/20 ring-2 ring-accent/50",
      )}
    >
      <MangaIcon className="size-5" />
    </span>
  )

  if (hint) {
    return (
      <MangaHint side={side}>
        {/* The trigger is the button itself: a click on it is the hint's "open". */}
        <PopoverTrigger render={button}>{icon}</PopoverTrigger>
      </MangaHint>
    )
  }
  return (
    <FloatingButtonTooltip content={label} side={side} sideOffset={LABEL_OFFSET_PX} render={button}>
      {icon}
    </FloatingButtonTooltip>
  )
}

/**
 * The first-visit hint: an accent popover with an arrow at the button. It counts with the
 * cards that introduce features on websites (site intro), under their rules.
 */
function MangaHint({ side, children }: { side: FloatingButtonSide; children: React.ReactNode }) {
  const controller = getMangaController()
  const placement = side === "right" ? "left" : "right"
  return (
    <Popover
      open
      onOpenChange={(open, details) => {
        if (open) return
        if (details.reason === "escape-key") controller.hideHint("close")
        // Tab was pressed right before the button: as long as the popover stays open, it holds
        // the focus back from there.
        else if (details.reason === "focus-out") controller.hideHint(null)
      }}
    >
      {children}
      <PopoverContent
        container={shadowWrapper ?? document.body}
        side={placement}
        sideOffset={16}
        initialFocus={false}
        finalFocus={false}
        // As wide as its text, up to the cap: placed at the screen's edge, `w-auto` shrinks it to a
        // word a line.
        className="notranslate w-max max-w-72 flex-row items-start gap-1 bg-accent py-2 pr-1.5 pl-3 text-accent-foreground shadow-lg ring-0"
      >
        <PopoverPrimitive.Arrow
          className={cn(
            "size-3 rotate-45 rounded-[2px] bg-accent",
            "data-[side=left]:-right-[6px] data-[side=right]:-left-[6px]",
          )}
        />
        <div className="py-0.5 pr-1">
          <p className="text-base leading-snug font-medium">{i18n.t("manga.hint.title")}</p>
          <p className="mt-0.5 text-[13px] leading-snug">{i18n.t("manga.hint.description")}</p>
        </div>
        <Button
          variant="ghost-secondary"
          size="icon-xs"
          aria-label={i18n.t("manga.hint.close")}
          className="text-accent-foreground/85 hover:bg-white/15 hover:text-accent-foreground"
          onClick={() => controller.hideHint("close")}
        >
          <IconX />
        </Button>
      </PopoverContent>
    </Popover>
  )
}
