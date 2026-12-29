import { createContext, use } from "react"

export interface SelectionCustomActionContextValue {
  openToolbarCustomAction: (actionId: string, triggerElement: HTMLElement | null) => void
}

/**
 * What a toolbar's action buttons do: open the action's popover on a web page, or show its
 * results in the translation hub.
 */
export const SelectionCustomActionContext = createContext<SelectionCustomActionContextValue | null>(
  null,
)

export function useSelectionCustomActionPopover() {
  const context = use(SelectionCustomActionContext)
  if (!context) {
    throw new Error(
      "Selection custom action triggers must be used within SelectionCustomActionProvider.",
    )
  }

  return context
}
