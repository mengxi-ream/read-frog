import type { ComponentProps } from "react"
import { Badge } from "@/components/ui/base-ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { i18n } from "@/utils/i18n"

/** A whole number when it is one, else one decimal: "3", "2.5". */
export function formatCreditRateMultiple(multiple: number): string {
  return Number.isInteger(multiple) ? String(multiple) : multiple.toFixed(1)
}

/**
 * How many times as fast as another model a Built-in AI model uses credit,
 * such as "20×", on a model the account can already run. The tooltip names
 * the model it is compared with; the same sentence is the badge's accessible
 * name, so a screen reader reads it as part of the row.
 */
export function CreditRateBadge({
  multiple,
  baselineName,
  tooltipContainer,
  tooltipPositionerClassName,
}: {
  multiple: number
  baselineName: string
  /**
   * Portal target for the tooltip. Pass it when rendering inside a shadow root
   * (e.g. the selection popover) so the tooltip lands where the extension's
   * styles reach.
   */
  tooltipContainer?: ComponentProps<typeof TooltipContent>["container"]
  /**
   * Classes for the tooltip's positioner. Inside the selection popover, pass
   * its overlay layer: the default z-50 paints under the popover and its menus.
   */
  tooltipPositionerClassName?: string
}) {
  const rate = formatCreditRateMultiple(multiple)
  const description = i18n.t("hostedAi.creditRate.tooltip", [rate, baselineName])

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge
            size="sm"
            role="img"
            aria-label={description}
            data-slot="credit-rate-badge"
            // Not focusable: it sits inside a SelectItem (`role="option"`),
            // where a focusable descendant breaks the listbox's keyboard
            // navigation. pointer-events-auto keeps the tooltip working in a
            // disabled row, which sets pointer-events-none. The text colour is
            // important because a highlighted menu row recolours every
            // descendant.
            className="pointer-events-auto bg-warning/12 text-warning! tabular-nums dark:bg-warning/20"
          />
        }
      >
        {`${rate}×`}
      </TooltipTrigger>
      <TooltipContent
        container={tooltipContainer}
        positionerClassName={tooltipPositionerClassName}
        // The selection popover portals tooltips into a zero-width box, where
        // the default fit-content width shrinks to the longest word. Size to
        // the text instead; the max width still wraps a long name.
        className="w-max"
      >
        {description}
      </TooltipContent>
    </Tooltip>
  )
}
