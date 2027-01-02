import type { Ref } from "react"
import type { FloatingButtonSide } from "@/types/config/floating-button"
import { cn } from "@/utils/styles/utils"
import { ShortcutTooltipLabel } from "../../../../selection/selection-toolbar/shortcut-hint"
import { FloatingButtonTooltip } from "./floating-button-tooltip"

/** A round button of the floating button's column, slid out from the edge or tucked into it. */
export function getHiddenButtonClassName({
  side,
  expanded,
  className,
}: {
  side: FloatingButtonSide
  expanded: boolean
  className?: string
}) {
  return cn(
    "relative cursor-pointer rounded-full border border-border bg-white p-1.5 text-neutral-600 shadow-lg transition-[translate,opacity] duration-300 hover:bg-neutral-100 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800",
    side === "right" ? "mr-2" : "ml-2",
    expanded ? "translate-x-0" : side === "right" ? "translate-x-12" : "-translate-x-12",
    className,
  )
}

export default function HiddenButton({
  icon,
  label,
  shortcutParts,
  onClick,
  children,
  className,
  side = "right",
  expanded = false,
  buttonRef,
}: {
  icon: React.ReactNode
  label: string
  /** Its keys as key caps, shown after the label in the tooltip. */
  shortcutParts?: string[]
  onClick: () => void
  children?: React.ReactNode
  className?: string
  side?: FloatingButtonSide
  expanded?: boolean
  buttonRef?: Ref<HTMLButtonElement>
}) {
  return (
    <FloatingButtonTooltip
      content={<ShortcutTooltipLabel label={label} parts={shortcutParts} />}
      side={side}
      render={
        <button
          ref={buttonRef}
          type="button"
          aria-label={label}
          className={getHiddenButtonClassName({ side, expanded, className })}
          onClick={onClick}
        />
      }
    >
      {icon}
      {children}
    </FloatingButtonTooltip>
  )
}
