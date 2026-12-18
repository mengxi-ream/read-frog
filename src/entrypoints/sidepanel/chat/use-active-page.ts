import type { Browser } from "#imports"
import type { ActivePage, PageState } from "@/utils/chat/page-state"
import { useCallback, useEffect, useState } from "react"
import { NO_HIGHLIGHTS, readPageState } from "@/utils/chat/page-state"

export type { ActivePage, PageState }

/** A tab's page, or null for one Chat has nothing to say about: the browser's own pages, a blank tab. */
export function toActivePage(
  tab: Pick<Browser.tabs.Tab, "id" | "title" | "url"> | undefined,
): ActivePage | null {
  if (!tab || typeof tab.id !== "number" || !tab.url) return null
  if (!/^(?:https?|file):/i.test(tab.url)) return null
  return { tabId: tab.id, title: tab.title ?? "", url: tab.url }
}

/** Until it is read, a page is taken to be readable, as nearly all are. */
const UNREAD: PageState = { readable: true, selection: "", highlights: NO_HIGHLIGHTS }

/**
 * The text selected on the page, the words annotated on it, and whether the
 * page can be read at all, read when the user comes to the panel: when the
 * pointer enters it or it takes focus, and when the page changes. The panel is
 * not told of every selection or annotation as it is made; it asks when it
 * matters. `read` is the host's (`PanelHost.readPageState`).
 */
export function usePageState(
  page: ActivePage | null,
  read: (tabId: number) => Promise<PageState> = readPageState,
): PageState {
  const [state, setState] = useState({ tabId: -1, url: "", ...UNREAD })
  const tabId = page?.tabId ?? null
  const url = page?.url ?? ""

  const refresh = useCallback(() => {
    if (tabId === null) return
    void read(tabId).then((next) => setState({ tabId, url, ...next }))
  }, [read, tabId, url])

  useEffect(() => {
    refresh()
    // On the root element it fires once, as the pointer comes in from the page.
    const root = document.documentElement
    window.addEventListener("focus", refresh)
    root.addEventListener("pointerenter", refresh)
    return () => {
      window.removeEventListener("focus", refresh)
      root.removeEventListener("pointerenter", refresh)
    }
  }, [refresh])

  // What was read of another page says nothing of this one.
  if (state.tabId !== tabId || state.url !== url) return UNREAD
  return { readable: state.readable, selection: state.selection, highlights: state.highlights }
}
