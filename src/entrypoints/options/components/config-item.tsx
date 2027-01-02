import type { ReactNode } from "react"
import { cn } from "@/utils/styles/utils"

export interface ConfigItemProps {
  id?: string
  /** Omit to hang the row off the previous item's title instead of giving it one. */
  title?: ReactNode
  /** Omit where the title says everything; the block is dropped rather than left empty. */
  description?: ReactNode
  /** The control. Omit for a row that only says something; no control column is left for it. */
  children?: ReactNode
  /** `vertical` stacks the control under the label — for controls too wide to sit beside it. */
  orientation?: "horizontal" | "vertical"
  className?: string
  titleClassName?: string
}

const LAYOUT = {
  horizontal: {
    root: "flex-wrap items-center justify-between gap-3",
    // The label takes the slack, but only down to a control column wide enough to hold a
    // select — without the floor, a long description squeezes the control to its own width.
    // In a row too narrow for 320px of each, the label gives way, down to 128px, before the
    // control goes under it. Much less and a description is a word or two a line; much more and,
    // on a 360px phone, one menu goes under its label while the ones around it stay beside theirs.
    label: "min-w-[clamp(128px,calc(100%-332px),320px)] flex-1",
    // The floor is for selects, and only in a row with room for it beside a label of 128px: in a
    // narrower one it would send a switch under its label, into the middle of the row.
    control: "min-w-[clamp(0px,calc((100%-250px)*999),110px)] items-end",
  },
  vertical: {
    root: "flex-col gap-4",
    label: "w-full",
    control: "w-full",
  },
} as const

export function ConfigItem({
  id,
  title,
  description,
  children,
  orientation = "horizontal",
  className,
  titleClassName,
}: ConfigItemProps) {
  const layout = LAYOUT[orientation]

  return (
    <div id={id} className={cn("relative flex w-full", layout.root, className)}>
      <div className={layout.label}>
        <div className="flex flex-col items-start justify-start gap-1">
          {title && (
            <h3 className={cn("text-sm leading-5 font-medium", titleClassName)}>{title}</h3>
          )}
          {description !== undefined && (
            <div className="text-[13px] leading-[18px] text-pretty text-muted-foreground">
              {description}
            </div>
          )}
        </div>
      </div>
      {children !== undefined && (
        <div className={cn("flex flex-col justify-start", layout.control)}>{children}</div>
      )}
    </div>
  )
}
