import { i18n } from "@/utils/i18n"

/** How many highlights go with a message, as its chip and the sent message say it. */
export function highlightsLabel(count: number): string {
  return i18n.t(
    count === 1 ? "sidePanel.chat.context.highlightsOne" : "sidePanel.chat.context.highlightsOther",
    [count],
  )
}
