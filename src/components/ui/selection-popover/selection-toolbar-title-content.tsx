import type { ReactNode } from "react"
import { SelectionPopover } from "@/components/ui/selection-popover"
import { cn } from "@/utils/styles/utils"

export function SelectionToolbarTitleContent({
  className,
  icon,
  title,
}: {
  className?: string
  /** Sized and coloured here. */
  icon: ReactNode
  title: ReactNode
}) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      <span className="flex size-4.5 shrink-0 text-muted-foreground [&>svg]:size-full">{icon}</span>
      <SelectionPopover.Title className="truncate">{title}</SelectionPopover.Title>
    </div>
  )
}
