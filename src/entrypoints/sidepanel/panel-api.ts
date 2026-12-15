import { useEffect, useState } from "react"
import { browser } from "#imports"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("sidepanel/panel-api")

export type PanelSide = "left" | "right"

interface ChromiumSidePanelApi {
  getLayout?: () => Promise<{ side?: PanelSide }>
}

/** The id of the window the panel is in, once the browser has said; null until then. */
export function useCurrentWindowId(): number | null {
  const [windowId, setWindowId] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    browser.windows.getCurrent().then(
      (window) => {
        if (!cancelled && typeof window.id === "number") setWindowId(window.id)
      },
      (error: unknown) => log.warn("Failed to read the panel's window", { error }),
    )
    return () => {
      cancelled = true
    }
  }, [])

  return windowId
}

/**
 * Which side of the window the panel is on. Chrome 140 and later say (users pick the side in
 * Chrome's settings); elsewhere it is taken to be the right.
 */
export function usePanelSide(): PanelSide {
  const [side, setSide] = useState<PanelSide>("right")

  useEffect(() => {
    let cancelled = false
    const { sidePanel } = browser as unknown as { sidePanel?: ChromiumSidePanelApi }
    if (typeof sidePanel?.getLayout === "function") {
      sidePanel.getLayout().then(
        (layout) => {
          if (!cancelled && layout?.side === "left") setSide("left")
        },
        (error: unknown) => log.warn("Failed to read the side panel's layout", { error }),
      )
    }
    return () => {
      cancelled = true
    }
  }, [])

  return side
}
