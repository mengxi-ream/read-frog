import type { SidePanelToolId } from "./tools"
import { useEffect, useEffectEvent } from "react"
import { onMessage, sendMessage } from "@/utils/message"

/**
 * Shows the tool a keyboard shortcut asked for (background/side-panel.ts): as the panel loads
 * after the key opened it, or at once when it was already open.
 */
export function useRequestedTool(windowId: number | null, show: (tool: SidePanelToolId) => void) {
  const showTool = useEffectEvent(show)

  useEffect(() => {
    if (windowId === null) return undefined
    const take = () => {
      sendMessage("takeSidePanelTool", { windowId }).then(
        (tool) => {
          if (tool) showTool(tool)
        },
        () => {},
      )
    }
    take()
    return onMessage("sidePanelToolRequested", take)
  }, [windowId])
}
