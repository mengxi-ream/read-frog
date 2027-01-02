import type { PageHighlight } from "@/utils/chat/types"
import { browser } from "#imports"
import { clipSelection } from "@/utils/chat/page-context"
import { PANEL_SELECTION_WINDOW_KEY } from "@/utils/content-runtime/parts"
import { sendMessage } from "@/utils/message"

/** The page open beside the panel. */
export interface ActivePage {
  tabId: number
  title: string
  url: string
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
  /**
   * The text selected on the page, "" for none. On a phone also the text that was as the panel
   * opened, which the page has selected no more (`PANEL_SELECTION_WINDOW_KEY`).
   */
  selection: string
  /** The words annotated on the page, in the order they were made, and then the page's own marks. */
  highlights: PageHighlight[]
}

export const NO_HIGHLIGHTS: PageHighlight[] = []

/** A file the browser shows in a viewer of its own: a PDF, an image, a video or a sound. */
const VIEWED_FILE = /^(?:application\/pdf|image\/|video\/|audio\/)/i

/**
 * The highlights of the tab's page, which only the page itself has: none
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
 * Whether the tab's page can be read, its selection (`PageState.selection`), from whichever
 * of its frames has one, and what is highlighted on it. Run by the browser's own panel, and by
 * the background for the panel in a page in every browser: in Firefox that panel can't run
 * scripts in a tab, and in Safari it would take the page down trying.
 */
export async function readPageState(tabId: number): Promise<PageState> {
  const highlights = readHighlights(tabId)
  try {
    const results = await browser.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (heldKey: string) => ({
        selection:
          globalThis.getSelection?.()?.toString() ||
          (globalThis as unknown as Record<string, string | undefined>)[heldKey] ||
          "",
        contentType: document.contentType,
      }),
      args: [PANEL_SELECTION_WINDOW_KEY],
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
