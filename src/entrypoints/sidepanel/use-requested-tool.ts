import type { SidePanelToolRequest } from "./tools"
import { useEffect, useEffectEvent } from "react"
import { onMessage, sendMessage } from "@/utils/message"

/**
 * Shows the tool a keyboard shortcut, a follow-up or annotation mode's Ask Chat asked for
 * (background/side-panel.ts): as the panel loads after the request opened it, or at once when it
 * was already open.
 */
export function useRequestedTool(
  windowId: number | null,
  show: (request: SidePanelToolRequest) => void,
) {
  const showTool = useEffectEvent(show)

  useEffect(() => {
    if (windowId === null) return undefined
    const take = () => {
      sendMessage("takeSidePanelTool", { windowId }).then(
        (request) => {
          if (request) showTool(request)
        },
        () => {},
      )
    }
    take()
    return onMessage("sidePanelToolRequested", take)
  }, [windowId])
}
