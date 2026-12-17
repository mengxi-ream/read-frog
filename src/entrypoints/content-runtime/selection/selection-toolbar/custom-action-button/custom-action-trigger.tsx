import type { MouseEvent } from "react"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { useCallback } from "react"
import { Icon } from "@/components/icon"
import { SelectionToolbarTooltip } from "@/components/ui/selection-popover/selection-tooltip"
import { ShortcutTooltipLabel } from "../shortcut-hint"
import { useSelectionCustomActionPopover } from "./context"

export function SelectionToolbarCustomActionTrigger({
  action,
  showShortcut = true,
}: {
  action: SelectionToolbarCustomAction
  /** Off where the action's keys don't run it: they work on web pages only. */
  showShortcut?: boolean
}) {
  const { openToolbarCustomAction } = useSelectionCustomActionPopover()

  const handleClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.currentTarget.blur()
      openToolbarCustomAction(action.id, event.currentTarget)
    },
    [action.id, openToolbarCustomAction],
  )

  return (
    <SelectionToolbarTooltip
      content={
        <ShortcutTooltipLabel
          label={action.name}
          shortcut={showShortcut ? action.shortcut : undefined}
        />
      }
      render={
        <button
          type="button"
          aria-label={action.name}
          className="flex h-7 shrink-0 cursor-pointer items-center justify-center px-2 hover:bg-muted"
          onClick={handleClick}
        />
      }
    >
      <Icon icon={action.icon} className="size-4.5" />
    </SelectionToolbarTooltip>
  )
}
