import type { Config } from "@/types/config/config"
import type { FloatingButtonConfig, FloatingButtonToolId } from "@/types/config/floating-button"
import { FLOATING_BUTTON_TOOL_IDS } from "@/types/config/floating-button"
import { isFeatureOn } from "./features"
import { isSidePanelEnabled } from "./side-panel"

export interface FloatingButtonTool {
  id: FloatingButtonToolId
  /** Shown as a button above the frog, not only in the Toolkit panel. */
  pinned: boolean
}

/** What a page gives the tools to work on: its text and pictures, or a manga reader's pages. */
export type PageContent = "text" | "manga"

/** Where each tool has something to do. Elsewhere it stays in the Toolkit panel, pinned or not. */
const USEFUL_ON: Record<FloatingButtonToolId, readonly PageContent[]> = {
  sidePanel: ["text", "manga"],
  difficultWords: ["text"],
  translate: ["text"],
  imageTranslation: ["text"],
}

export function isToolUsefulOn(id: FloatingButtonToolId, content: PageContent): boolean {
  return USEFUL_ON[id].includes(content)
}

/**
 * What a click on the frog does: the side panel only where it can show, so not on phones and
 * tablets, nor with simple mode's switch for it off. Elsewhere the frog translates, whatever its
 * click action says.
 */
export function getFrogClickAction(config: Pick<Config, "sidePanel" | "floatingButton">) {
  return config.floatingButton.clickAction === "panel" && isSidePanelEnabled(config)
    ? "panel"
    : "translate"
}

function isKnownToolId(id: string): id is FloatingButtonToolId {
  return (FLOATING_BUTTON_TOOL_IDS as readonly string[]).includes(id)
}

/**
 * Every tool once, in the stored order. One the order lacks goes last; one this
 * build does not know (a newer build's, come through sync) is left out.
 */
function getToolOrder(floatingButton: FloatingButtonConfig): FloatingButtonToolId[] {
  const stored = [...new Set(floatingButton.order.filter(isKnownToolId))]
  return [...stored, ...FLOATING_BUTTON_TOOL_IDS.filter((id) => !stored.includes(id))]
}

/**
 * The floating button's tools, top to bottom: the Toolkit panel's rows, in the
 * order and with the pins it set. A tool that does what a click on the frog
 * does is left out.
 *
 * Difficult words and picture translation also depend on the account; the caller asks about that.
 */
export function getFloatingButtonTools(config: Config): FloatingButtonTool[] {
  const frogAction = getFrogClickAction(config)
  const available: Record<FloatingButtonToolId, boolean> = {
    sidePanel: isSidePanelEnabled(config) && frogAction !== "panel",
    difficultWords: config.difficultWords.enabled,
    translate: isFeatureOn(config, "pageTranslation") && frogAction !== "translate",
    imageTranslation: isFeatureOn(config, "imageTranslation"),
  }
  return getToolOrder(config.floatingButton)
    .filter((id) => available[id])
    .map((id) => ({ id, pinned: !config.floatingButton.unpinned.includes(id) }))
}

/** The tools of `orderedIds` in that order, each in a place one of them held. */
export function reorderFloatingButtonTools(
  floatingButton: FloatingButtonConfig,
  orderedIds: readonly FloatingButtonToolId[],
): FloatingButtonConfig {
  const moved = new Set(orderedIds)
  let next = 0
  const order = getToolOrder(floatingButton).map((id) =>
    moved.has(id) ? (orderedIds[next++] ?? id) : id,
  )
  return { ...floatingButton, order }
}

export function setFloatingButtonToolPinned(
  floatingButton: FloatingButtonConfig,
  id: FloatingButtonToolId,
  pinned: boolean,
): FloatingButtonConfig {
  const unpinned = floatingButton.unpinned.filter((other) => other !== id)
  return { ...floatingButton, unpinned: pinned ? unpinned : [...unpinned, id] }
}
