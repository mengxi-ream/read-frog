import type { Config } from "@/types/config/config"
import type { FloatingButtonConfig, FloatingButtonToolId } from "@/types/config/floating-button"
import { FLOATING_BUTTON_TOOL_IDS } from "@/types/config/floating-button"
import { isBetaFeatureOn } from "./beta-features"
import { isFeatureOn } from "./features"
import { canPageOpenSidePanel, canSidePanelOpenHere, isSidePanelEnabled } from "./side-panel"

export interface FloatingButtonTool {
  id: FloatingButtonToolId
  /** Shown as a button above the frog, not only in the Toolkit panel. */
  pinned: boolean
}

/**
 * Whether a click on the frog can open the side panel: it is enabled, and a click in the page can
 * open it. Where it cannot, the frog translates, whatever its click action says.
 */
export function canFrogOpenSidePanel(config: Pick<Config, "sidePanel">): boolean {
  return isSidePanelEnabled(config) && canPageOpenSidePanel()
}

/** What a click on the frog does: the side panel only where the frog can open it. */
export function getFrogClickAction(config: Pick<Config, "sidePanel" | "floatingButton">) {
  return config.floatingButton.clickAction === "panel" && canFrogOpenSidePanel(config)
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
 * The floating button's tools, top to bottom. With the Toolkit beta on, they
 * are the panel's rows, in the order and with the pins it set, and a tool that
 * does what a click on the frog does is left out. With it off, the buttons are
 * the ones from before the Toolkit: difficult words and translate, all shown.
 *
 * Difficult words also depends on the account; the caller asks about that.
 */
export function getFloatingButtonTools(config: Config): FloatingButtonTool[] {
  const toolkit = isBetaFeatureOn(config, "toolkit")
  const frogAction = getFrogClickAction(config)
  const available: Record<FloatingButtonToolId, boolean> = {
    sidePanel:
      toolkit && isSidePanelEnabled(config) && canSidePanelOpenHere() && frogAction !== "panel",
    difficultWords: config.difficultWords.enabled,
    translate: isFeatureOn(config, "pageTranslation") && (!toolkit || frogAction !== "translate"),
  }
  const order = toolkit ? getToolOrder(config.floatingButton) : FLOATING_BUTTON_TOOL_IDS
  return order
    .filter((id) => available[id])
    .map((id) => ({ id, pinned: !toolkit || !config.floatingButton.unpinned.includes(id) }))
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
