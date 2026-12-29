import type { NoteOriginInput } from "@read-frog/definitions"
import type { SelectionSession } from "./selection-toolbar/atoms"
import type { ContextMenuSelection } from "./selection-toolbar/use-selection-open-request"
import type { PageSource } from "@/utils/page-source"
import { createContext, use } from "react"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { onMessage } from "@/utils/message"
import { DOCUMENT_PAGE_SOURCE } from "@/utils/page-source"

/** Hands `handle` each pick of an item in the right-click menu; returns how to stop. */
export type MenuActionListener<T> = (handle: (menu: T) => void) => () => void

/** The items of a selection's right-click menu, each heard by what acts on it. */
export interface SelectionMenuListeners {
  translate: MenuActionListener<ContextMenuSelection>
  customAction: MenuActionListener<ContextMenuSelection & { actionId: string }>
  readAloud: MenuActionListener<ContextMenuSelection>
}

/**
 * Where the selection toolbar and its cards run. On a web page, the content runtime shows them
 * over the page's text, and a card's page is the document. In the side panel, an extension page,
 * they show over the panel's own text (Chat's answers, Translate's results): what the page has
 * and the panel hasn't is left out there (annotation, and hiding the toolbar until the page
 * reloads or on its site), and a card's page is the page beside the panel.
 */
export interface SelectionSurface {
  kind: "page" | "panel"
  /** The page a card's text is from, for its prompt's {{webTitle}}, {{webUrl}} and {{webContent}}. */
  pageSource: (session: SelectionSession | null) => PageSource
  /** Where a note saved from a card on the selection links back to. */
  noteOrigin: (session: SelectionSession | null) => NoteOriginInput | null
  menu: SelectionMenuListeners
}

/**
 * The background sends a menu's item to the frame the menu was opened in, or to the whole tab
 * where the browser names no frame. A menu opened in a book section of the ebook reader goes to
 * the top frame instead, marked `fromEbookSection`: its selection is the book's, not this frame's.
 */
const PAGE_MENU: SelectionMenuListeners = {
  translate: (handle) =>
    onMessage("openSelectionTranslationFromContextMenu", (message) => handle(message.data)),
  customAction: (handle) =>
    onMessage("openSelectionCustomActionFromContextMenu", (message) => handle(message.data)),
  readAloud: (handle) =>
    onMessage("readAloudSelectionFromContextMenu", (message) => handle(message.data)),
}

export const PAGE_SELECTION_SURFACE: SelectionSurface = {
  kind: "page",
  pageSource: () => DOCUMENT_PAGE_SOURCE,
  noteOrigin: (session) => session?.noteOrigin ?? null,
  menu: PAGE_MENU,
}

export const SelectionSurfaceContext = createContext<SelectionSurface>(PAGE_SELECTION_SURFACE)

export function useSelectionSurface(): SelectionSurface {
  return use(SelectionSurfaceContext)
}

/** The title of a card's page: the one given, or the document's own. */
export function getPageSourceTitle(page: PageSource): string {
  return page.kind === "given" ? page.title : getSourceDocumentTitle()
}
