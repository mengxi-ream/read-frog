import type { Browser } from "#imports"
import type { PageHighlight } from "@/utils/chat/types"
import { useCallback, useEffect, useState } from "react"
import { browser } from "#imports"
import { clipSelection } from "@/utils/chat/page-context"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"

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

/** What the panel finds out about the page by running a script in it. */
export interface PageState {
  /**
   * Whether Chat's tools can read the page. Not when the browser keeps the
   * extension out, as of its own pages and the web store, nor when the tab
   * shows a file in the browser's own viewer, as a PDF: the extension gets in,
   * and finds no text.
   */
  readable: boolean
  /** The text selected on the page, "" for none. */
  selection: string
  /** The words annotated on the page, in the order they were made. */
  highlights: PageHighlight[]
}

const NO_HIGHLIGHTS: PageHighlight[] = []

/** Until it is read, a page is taken to be readable, as nearly all are. */
const UNREAD: PageState = { readable: true, selection: "", highlights: NO_HIGHLIGHTS }

/** A file the browser shows in a viewer of its own: a PDF, an image, a video or a sound. */
const VIEWED_FILE = /^(?:application\/pdf|image\/|video\/|audio\/)/i

/**
 * The words annotated on the tab's page, which only the page itself has: none
 * where Read Frog does not run in it.
 */
async function readHighlights(tabId: number): Promise<PageHighlight[]> {
  try {
    const highlights = await sendMessage("getPageHighlights", undefined, { tabId, frameId: 0 })
    return Array.isArray(highlights) && highlights.length > 0 ? highlights : NO_HIGHLIGHTS
  } catch {
    return NO_HIGHLIGHTS
  }
}

/**
 * Whether the tab's page can be read, what is selected in it, in whichever of
 * its frames has a selection, and what is annotated on it.
 */
async function readPageState(tabId: number): Promise<PageState> {
  const highlights = readHighlights(tabId)
  try {
    const results = await browser.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => ({
        selection: globalThis.getSelection?.()?.toString() ?? "",
        contentType: document.contentType,
      }),
    })
    const readable = !results.some(
      ({ frameId, result }) => frameId === 0 && VIEWED_FILE.test(result?.contentType ?? ""),
    )
    const selection = results
      .map(({ result }) => result?.selection)
      .find((text) => typeof text === "string" && text.trim() !== "")
    return {
      readable,
      selection: readable && selection ? clipSelection(selection) : "",
      highlights: readable ? await highlights : NO_HIGHLIGHTS,
    }
  } catch {
    return { readable: false, selection: "", highlights: NO_HIGHLIGHTS }
  }
}

/**
 * The text selected on the page, the words annotated on it, and whether the
 * page can be read at all, read when the user comes to the panel: when the
 * pointer enters it or it takes focus, and when the page changes. The panel is
 * not told of every selection or annotation as it is made; it asks when it
 * matters.
 */
export function usePageState(page: ActivePage | null): PageState {
  const [state, setState] = useState({ tabId: -1, url: "", ...UNREAD })
  const tabId = page?.tabId ?? null
  const url = page?.url ?? ""

  const refresh = useCallback(() => {
    if (tabId === null) return
    void readPageState(tabId).then((read) => setState({ tabId, url, ...read }))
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

  // What was read of another page says nothing of this one.
  if (state.tabId !== tabId || state.url !== url) return UNREAD
  return { readable: state.readable, selection: state.selection, highlights: state.highlights }
}
