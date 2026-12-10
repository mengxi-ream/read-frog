import type { Browser } from "#imports"
import { useCallback, useEffect, useState } from "react"
import { browser } from "#imports"
import { clipSelection } from "@/utils/chat/page-context"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("sidepanel/chat/active-page")

/** The page open beside the panel: the active tab of the panel's window. */
export interface ActivePage {
  tabId: number
  title: string
  url: string
}

/** A tab's page, or null for one Chat has nothing to say about: the browser's own pages, a blank tab. */
function toActivePage(tab: Browser.tabs.Tab | undefined): ActivePage | null {
  if (!tab || typeof tab.id !== "number" || !tab.url) return null
  if (!/^(?:https?|file):/i.test(tab.url)) return null
  return { tabId: tab.id, title: tab.title ?? "", url: tab.url }
}

/** The page beside the panel, followed as the user switches tabs and the tab navigates. */
export function useActivePage(windowId: number | null): ActivePage | null {
  const [page, setPage] = useState<ActivePage | null>(null)

  useEffect(() => {
    if (windowId === null) return undefined
    let cancelled = false

    const read = () => {
      browser.tabs.query({ active: true, windowId }).then(
        ([tab]) => {
          if (!cancelled) setPage(toActivePage(tab))
        },
        (error: unknown) => log.warn("Could not read the active tab", { error }),
      )
    }

    const handleActivated = (info: { windowId: number }) => {
      if (info.windowId === windowId) read()
    }
    const handleUpdated = (
      _tabId: number,
      changeInfo: { title?: string; url?: string; status?: string },
      tab: Browser.tabs.Tab,
    ) => {
      if (tab.windowId !== windowId || !tab.active) return
      if (changeInfo.title !== undefined || changeInfo.url !== undefined || changeInfo.status) {
        setPage(toActivePage(tab))
      }
    }

    read()
    browser.tabs.onActivated.addListener(handleActivated)
    browser.tabs.onUpdated.addListener(handleUpdated)
    return () => {
      cancelled = true
      browser.tabs.onActivated.removeListener(handleActivated)
      browser.tabs.onUpdated.removeListener(handleUpdated)
    }
  }, [windowId])

  return page
}

/** What is selected in the tab, in whichever of its frames has a selection. */
async function readSelection(tabId: number): Promise<string> {
  try {
    const results = await browser.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => globalThis.getSelection?.()?.toString() ?? "",
    })
    for (const { result } of results) {
      if (typeof result === "string" && result.trim()) return clipSelection(result)
    }
  } catch {
    // A page the browser keeps extensions out of: it has no selection to offer.
  }
  return ""
}

/**
 * The text selected on the page, read when the user comes to the panel: when
 * the pointer enters it or it takes focus, and when the page changes. The
 * panel is not told of every selection as it is made; it asks when it matters.
 */
export function usePageSelection(page: ActivePage | null): string {
  const [selection, setSelection] = useState({ tabId: -1, url: "", text: "" })
  const tabId = page?.tabId ?? null
  const url = page?.url ?? ""

  const refresh = useCallback(() => {
    if (tabId === null) return
    void readSelection(tabId).then((text) => setSelection({ tabId, url, text }))
  }, [tabId, url])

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

  // A selection read on another page says nothing of this one.
  return selection.tabId === tabId && selection.url === url ? selection.text : ""
}
