import type { ComponentProps, ComponentType, ReactNode } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import { TooltipContent } from "@/components/ui/base-ui/tooltip"
import { cn } from "@/utils/styles/utils"

/**
 * An outline tile of the popup's row: its icon, with its name under it. The side padding is
 * 2px because the longest names need the 56px that leaves: with 4px, Russian "Настройки" was
 * clipped and Spanish "Traducción de archivos" took three lines.
 */
export const tileClassName =
  "relative h-auto min-h-[60px] w-full min-w-0 flex-col justify-start gap-1 px-0.5 py-2.5 text-xs leading-tight font-medium whitespace-normal [&_svg:not([class*='size-'])]:size-5"

/**
 * The tiles of a row are as tall as the tallest, so the name takes the room left under the
 * icon and is centred in it: the icons stay on one line, a one-line name sits in the middle of
 * the band a two-line name fills, and nothing is measured.
 */
export function TileLabel({ children }: { children: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 items-center justify-center self-stretch">
      <span className="line-clamp-2 text-center text-pretty">{children}</span>
    </span>
  )
}

export function TileButton({
  icon: Icon,
  label,
  className,
  children,
  ...props
}: ComponentProps<typeof Button> & {
  icon: ComponentType<{ className?: string }>
  label: string
}) {
  return (
    <Button type="button" variant="outline" className={cn(tileClassName, className)} {...props}>
      <Icon />
      <TileLabel>{label}</TileLabel>
      {children}
    </Button>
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
