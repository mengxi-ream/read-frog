import type { SidePanelTool } from "./tools"
import { useAtomValue } from "jotai"
import { useState } from "react"
import { configAtom } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { ComingSoonTool } from "./components/coming-soon-tool"
import { NarrowNotice } from "./components/narrow-notice"
import { SidePanelRail } from "./components/rail"
import { useCurrentWindowId, usePanelClose, usePanelSide } from "./panel-api"
import { DEFAULT_SIDE_PANEL_TOOL_ID, getSidePanelTools, SIDE_PANEL_TOOLS } from "./tools"
import { TranslateTool } from "./translate/translate-tool"

export function SidePanelApp() {
  const config = useAtomValue(configAtom)
  const tools = getSidePanelTools(config)
  const [toolId, setToolId] = useState(DEFAULT_SIDE_PANEL_TOOL_ID)
  const activeTool: SidePanelTool =
    tools.find((tool) => tool.id === toolId) ?? tools[0] ?? SIDE_PANEL_TOOLS[0]
  const hasTranslate = tools.some((tool) => tool.id === "translate")
  const windowId = useCurrentWindowId()
  const close = usePanelClose(windowId)
  const side = usePanelSide()

  return (
    <div className="flex h-screen bg-background text-foreground">
      {/* Below 320 px the tools give way to a note. The browser decides how narrow the panel
          gets, so this is the minimum the panel can set for itself. */}
      <NarrowNotice className="hidden max-[320px]:flex" />
      <div
        className={cn(
          "flex min-w-0 flex-1 max-[320px]:hidden",
          side === "left" && "flex-row-reverse",
        )}
      >
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Translate stays mounted under another tool, and while simple mode turns it off:
              mounted afresh, its cards would send the last text to every service again. */}
          <TranslateTool
            windowId={windowId}
            shown={hasTranslate && activeTool.id === "translate"}
          />
          {activeTool.id === "chat" && (
            <ComingSoonTool
              title={i18n.t("sidePanel.tools.chat")}
              icon={activeTool.icon}
              description={i18n.t("sidePanel.chatDescription")}
            />
          )}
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
