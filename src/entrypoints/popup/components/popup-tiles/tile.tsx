import type { ReactNode } from "react"
import type { AnimatedIconDef } from "@/components/icons/animated/engine"
import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { AnimatedIcon } from "@/components/icons/animated/animated-icon"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import { TooltipContent } from "@/components/ui/base-ui/tooltip"
import { cn } from "@/utils/styles/utils"

type TileVariant = "outline" | "outline-accent"

/** Pointing at the name lights the box up too: the box is the part that looks like a button. */
const BOX_STATE: Record<TileVariant, string> = {
  outline:
    "group-hover/tile:bg-muted dark:group-hover/tile:bg-input/50 group-aria-expanded/tile:bg-muted",
  "outline-accent":
    "group-hover/tile:border-accent group-hover/tile:bg-accent/10 dark:group-hover/tile:bg-accent/20",
}

/**
 * A tile of the popup's row: an outline box with the icon, and the name under it, outside the
 * box. Inside a bordered tile, the 320px popup left the longest words (Russian "Настройки",
 * Spanish "Traducción") touching the border; outside, a name has the column's whole width.
 * The whole tile is the one button, so a click on the name works too.
 *
 * The icon moves when the pointer rests on the tile or it gets keyboard focus (`AnimatedIcon`),
 * and the stroke that moves is drawn in the accent.
 */
export function TileButton({
  icon,
  label,
  variant = "outline",
  className,
  children,
  ...props
}: ButtonPrimitive.Props & {
  icon: AnimatedIconDef
  label: string
  variant?: TileVariant
}) {
  return (
    <ButtonPrimitive
      type="button"
      className={cn(
        "group/tile flex w-full min-w-0 flex-col items-center gap-1.5 outline-none select-none active:not-aria-[haspopup]:translate-y-px",
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          buttonVariants({ variant }),
          // Pressed, the tile moves as one: the box drops buttonVariants' own press shift.
          "active:not-aria-[haspopup]:translate-y-0",
          "relative h-10 w-full group-focus-visible/tile:border-ring group-focus-visible/tile:ring-3 group-focus-visible/tile:ring-ring/50 [&_svg:not([class*='size-'])]:size-5",
          BOX_STATE[variant],
        )}
      >
        <AnimatedIcon icon={icon} className="[&_[data-accent]]:stroke-accent-stroke" />
        {children}
      </span>
      <span
        className={cn(
          "line-clamp-2 w-full text-center text-[11px] leading-tight font-medium text-pretty",
          variant === "outline-accent"
            ? "text-foreground"
            : "text-muted-foreground group-hover/tile:text-foreground group-aria-expanded/tile:text-foreground",
        )}
      >
        {label}
      </span>
    </ButtonPrimitive>
  )
}

const NO_KEYS: readonly string[] = []

/** A tile's tooltip: what it does, and its keys under that when it has any. */
export function TileTooltipContent({
  children,
  keys = NO_KEYS,
}: {
  children: ReactNode
  keys?: readonly string[]
}) {
  return (
    <TooltipContent className="max-w-64 flex-col items-start text-wrap has-data-[slot=kbd]:pr-3">
      {children}
      {keys.length > 0 && (
        <KbdGroup className="flex">
          {keys.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
        </KbdGroup>
      )}
    </TooltipContent>
  )
}
