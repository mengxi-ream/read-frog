import type { SidePanelTool } from "./tools"
import { useAtomValue } from "jotai"
import { useState, useSyncExternalStore } from "react"
import { configAtom } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { ChatTool } from "./chat/chat-tool"
import { ComingSoonTool } from "./components/coming-soon-tool"
import { NarrowNotice } from "./components/narrow-notice"
import { SidePanelRail } from "./components/rail"
import { useCurrentWindowId, usePanelClose, usePanelSide } from "./panel-api"
import { DEFAULT_SIDE_PANEL_TOOL_ID, getSidePanelTools, SIDE_PANEL_TOOLS } from "./tools"
import { TranslateTool } from "./translate/translate-tool"
import { useRequestedTool } from "./use-requested-tool"

// Below 320 px the tools give way to a note. The browser decides how narrow the panel gets
// (Firefox lets its sidebar shrink to 200 px), so this is the minimum the panel can set.
const NARROW_PANEL_QUERY = "(width < 320px)"

/** Whether the panel is narrower than its tools are built for. */
function useIsNarrowPanel() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia?.(NARROW_PANEL_QUERY)
      query?.addEventListener("change", onChange)
      return () => query?.removeEventListener("change", onChange)
    },
    () => window.matchMedia?.(NARROW_PANEL_QUERY).matches ?? false,
  )
}

export function SidePanelApp() {
  const config = useAtomValue(configAtom)
  const tools = getSidePanelTools(config)
  const [toolId, setToolId] = useState(DEFAULT_SIDE_PANEL_TOOL_ID)
  const activeTool: SidePanelTool =
    tools.find((tool) => tool.id === toolId) ?? tools[0] ?? SIDE_PANEL_TOOLS[0]
  const hasTranslate = tools.some((tool) => tool.id === "translate")
  const windowId = useCurrentWindowId()
  useRequestedTool(windowId, setToolId)
  const close = usePanelClose(windowId)
  const side = usePanelSide()
  const narrow = useIsNarrowPanel()

  return (
    <div className="flex h-screen bg-background text-foreground">
      {/* Too narrow, the tools give way to a note, and Translate stops following the page:
          out of sight, every service would still translate each selection. */}
      {narrow && <NarrowNotice />}
      <div
        className={cn(
          "flex min-w-0 flex-1",
          narrow && "hidden",
          side === "left" && "flex-row-reverse",
        )}
      >
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Translate stays mounted under another tool, while simple mode turns it off and
              while the panel is too narrow: mounted afresh, its cards would send the last text
              to every service again. Chat stays mounted too, to keep its place. */}
          <TranslateTool
            windowId={windowId}
            shown={!narrow && hasTranslate && activeTool.id === "translate"}
          />
          <ChatTool windowId={windowId} shown={!narrow && activeTool.id === "chat"} />
          {activeTool.id === "review" && (
            <ComingSoonTool
              title={i18n.t("sidePanel.tools.review")}
              icon={activeTool.icon}
              description={i18n.t("sidePanel.reviewDescription")}
            />
          )}
        </main>
        <SidePanelRail
          tools={tools}
          activeToolId={activeTool.id}
          onToolChange={setToolId}
          onClose={close}
          side={side}
        />
      </div>
    </div>
  )
}
