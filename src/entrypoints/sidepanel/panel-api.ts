import { useEffect, useState } from "react"
import { browser } from "#imports"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("sidepanel/panel-api")

export type PanelSide = "left" | "right"

interface ChromiumSidePanelApi {
  close?: (options: { windowId: number }) => Promise<void> | void
  getLayout?: () => Promise<{ side?: PanelSide }>
}

interface FirefoxSidebarActionApi {
  close?: () => Promise<void> | void
}

/** Chrome's and Edge's close needs the panel's window; Firefox's closes this window's sidebar. */
export type PanelCloser =
  | { needsWindow: true; close: (windowId: number) => Promise<void> | void }
  | { needsWindow: false; close: () => Promise<void> | void }

/**
 * How the panel closes itself: `sidePanel.close` in Chrome and Edge (Chrome 141 and later),
 * `sidebarAction.close` in Firefox. Null where the browser has neither, so there is no close
 * button to show.
 */
export function getPanelCloser(extensionBrowser: object = browser): PanelCloser | null {
  const { sidePanel } = extensionBrowser as { sidePanel?: ChromiumSidePanelApi }
  if (typeof sidePanel?.close === "function") {
    const close = sidePanel.close.bind(sidePanel)
    return { needsWindow: true, close: (windowId) => close({ windowId }) }
  }

  const { sidebarAction } = extensionBrowser as { sidebarAction?: FirefoxSidebarActionApi }
  if (typeof sidebarAction?.close === "function") {
    return { needsWindow: false, close: sidebarAction.close.bind(sidebarAction) }
  }

  return null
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
 * Closes the panel, or null when it can't: no close API, or Chrome's window not known yet.
 * Firefox only closes the sidebar during a user action, so the click calls it directly.
 */
export function usePanelClose(windowId: number | null): (() => void) | null {
  const closer = getPanelCloser()
  if (!closer) return null
  const close = closer.needsWindow
    ? windowId === null
      ? null
      : () => closer.close(windowId)
    : closer.close
  if (!close) return null

  return () => {
    try {
      void Promise.resolve(close()).catch((error: unknown) => {
        log.error("Failed to close the side panel", { error })
      })
    } catch (error) {
      log.error("Failed to close the side panel", { error })
    }
  }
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
