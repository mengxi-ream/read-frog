import type { ComponentProps, ReactNode } from "react"
import type { FloatingButtonSide } from "@/types/config/floating-button"
import { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import { Popover, PopoverContent } from "@/components/ui/base-ui/popover"
import { cn } from "@/utils/styles/utils"
import { shadowWrapper } from "../main"

/**
 * A few words in the accent with an arrow at a button of the floating button's column, open for as
 * long as it is rendered.
 */
export function AccentHint({
  side,
  title,
  description,
  action,
  anchor,
  children,
  onOpenChange,
}: {
  /** The screen's edge the column is at. */
  side: FloatingButtonSide
  title: string
  description: string
  /** Stands after the words, as a close button does. */
  action?: ReactNode
  /** The button it points at, where that isn't a trigger among the children. */
  anchor?: ComponentProps<typeof PopoverContent>["anchor"]
  children?: ReactNode
  onOpenChange?: ComponentProps<typeof Popover>["onOpenChange"]
}) {
  return (
    <Popover open onOpenChange={onOpenChange}>
      {children}
      <PopoverContent
        container={shadowWrapper ?? document.body}
        anchor={anchor}
        side={side === "right" ? "left" : "right"}
        sideOffset={16}
        initialFocus={false}
        finalFocus={false}
        // As wide as its text, up to the cap: placed at the screen's edge, `w-auto` shrinks it to a
        // word a line.
        className={cn(
          "notranslate w-max max-w-[min(18rem,calc(100vw-10px))] flex-row items-start gap-1 bg-accent py-2 pl-3 text-accent-foreground shadow-lg ring-0",
          action ? "pr-1.5" : "pr-2",
        )}
      >
        <PopoverPrimitive.Arrow
          className={cn(
            "size-3 rotate-45 rounded-[2px] bg-accent",
            "data-[side=left]:-right-[6px] data-[side=right]:-left-[6px]",
          )}
        />
        <div className="py-0.5 pr-1">
          <p className="text-base leading-snug font-medium">{title}</p>
          <p className="mt-0.5 text-[13px] leading-snug">{description}</p>
        </div>
        {action}
      </PopoverContent>
    </Popover>
  )
}
