import type { SelectionSession } from "@/entrypoints/content-runtime/selection/selection-toolbar/atoms"
import type { ActivePage } from "@/utils/chat/page-state"
import type { PageSource } from "@/utils/page-source"

/**
 * Marks a piece of the panel's text that stands as a whole, as a Chat message does: a card
 * opened on a selection in it takes all of it as its page's text.
 */
export const PANEL_TEXT_ATTRIBUTE = "data-rf-panel-text"

const PANEL_TEXT_SELECTOR = `[${PANEL_TEXT_ATTRIBUTE}]`

function closestPanelText(node: Node | undefined): HTMLElement | null {
  const element = node instanceof Element ? node : node?.parentElement
  return element?.closest<HTMLElement>(PANEL_TEXT_SELECTOR) ?? null
}

/**
 * The text a selection in the panel was made in: the whole of the marked piece it is in, as a
 * Chat message, or else its paragraphs.
 */
function readPanelText(session: SelectionSession | null): string {
  if (!session) return ""
  const piece = closestPanelText(session.selectionSnapshot.ranges[0]?.startContainer)
  const text = piece ? piece.innerText || piece.textContent || "" : ""
  return text.trim() || session.contextSnapshot.text
}

/**
 * The page a card opened in the panel names: the page beside the panel, which Chat reads, with
 * the panel's text the selection is in as its text. The panel's own document is the extension's
 * page, its buttons and its other messages.
 */
export function panelPageSource(
  page: ActivePage | null,
  session: SelectionSession | null,
): PageSource {
  return {
    kind: "given",
    title: page?.title ?? "",
    url: page?.url ?? "",
    content: readPanelText(session),
  }
}
