import type { Config } from "@/types/config/config"
import { isFeatureOn } from "@/utils/features"

export type SidePanelToolId = "chat" | "translate" | "review"

export interface SidePanelTool {
  id: SidePanelToolId
  icon: string
  label: "sidePanel.tools.chat" | "sidePanel.tools.translate" | "sidePanel.tools.review"
}

/** The rail, top to bottom. */
export const SIDE_PANEL_TOOLS = [
  { id: "chat", icon: "tabler:message-circle", label: "sidePanel.tools.chat" },
  { id: "translate", icon: "tabler:language-hiragana", label: "sidePanel.tools.translate" },
  { id: "review", icon: "tabler:cards", label: "sidePanel.tools.review" },
] as const satisfies readonly SidePanelTool[]

/** The tool the panel opens on: the only one built so far. */
export const DEFAULT_SIDE_PANEL_TOOL_ID: SidePanelToolId = "translate"

/** The tools to show. Translate is the Translation Hub, so it leaves when simple mode turns that off. */
export function getSidePanelTools(config: Config): SidePanelTool[] {
  return SIDE_PANEL_TOOLS.filter(
    (tool) => tool.id !== "translate" || isFeatureOn(config, "translationHub"),
  )
}
