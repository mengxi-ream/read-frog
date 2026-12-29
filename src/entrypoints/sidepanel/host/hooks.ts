import type { SidePanelToolRequest } from "../tools"
import type { CurrentConversation, PanelSide, PanelTarget } from "./types"
import type { ActivePage } from "@/utils/chat/page-state"
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react"
import { useStoredConversation } from "../chat/use-conversation"
import { usePanelHost } from "./context"

/** What the panel belongs to; null until it is known. */
export function usePanelTarget(): PanelTarget | null {
  const { target } = usePanelHost()
  return useSyncExternalStore(target.subscribe, target.get)
}

export function usePanelSide(): PanelSide {
  const host = usePanelHost()
  const [side, setSide] = useState<PanelSide>("right")

  useEffect(() => {
    let cancelled = false
    void host.readSide().then((next) => {
      if (!cancelled) setSide(next)
    })
    return () => {
      cancelled = true
    }
  }, [host])

  return side
}

/** The page beside the panel, as it changes; null for one Chat has nothing to say about. */
export function useActivePage(target: PanelTarget | null): ActivePage | null {
  const host = usePanelHost()
  const [page, setPage] = useState<ActivePage | null>(null)

  useEffect(() => {
    if (target === null) return undefined
    return host.watchActivePage(target, setPage)
  }, [host, target])

  return page
}

/** Which conversation the panel shows. */
export function useCurrentConversation(target: PanelTarget | null): CurrentConversation {
  const host = usePanelHost()
  const store = useMemo(
    () => (target === null ? null : host.conversationStore(target)),
    [host, target],
  )
  return useStoredConversation(store)
}

/** Calls `show` with each tool a shortcut, a follow-up, Ask Chat or a page's question asks for. */
export function useRequestedTool(
  target: PanelTarget | null,
  show: (request: SidePanelToolRequest) => void,
) {
  const host = usePanelHost()
  const showTool = useEffectEvent(show)

  useEffect(() => {
    if (target === null) return undefined
    return host.watchRequestedTools(target, (request) => showTool(request))
  }, [host, target])
}

/** Calls `follow` with each selection made on the panel's pages while the page sends them. */
export function usePageSelection(target: PanelTarget | null, follow: (text: string) => void) {
  const host = usePanelHost()
  const followSelection = useEffectEvent(follow)

  useEffect(() => {
    if (target === null) return undefined
    return host.watchPageSelection(target, (text) => followSelection(text))
  }, [host, target])
}

/**
 * Tells the host the panel watches what it is handed. Called by the app after its other hooks:
 * a component's effects run after its children's, in the order its hooks were called.
 */
export function usePanelReady(target: PanelTarget | null) {
  const host = usePanelHost()

  useEffect(() => {
    if (target !== null) host.ready()
  }, [host, target])
}
