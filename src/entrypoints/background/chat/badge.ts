import type { Config } from "@/types/config/config"
import { browser } from "#imports"
import { countWaitingConversations } from "@/utils/chat/store"
import { getLocalConfig } from "@/utils/config/storage"
import { createLogger } from "@/utils/logging/logger"
import { isSidePanelEnabled } from "@/utils/side-panel"

const log = createLogger("background/chat/badge")

/** A color the white count reads against, on a light toolbar and a dark one. */
const BADGE_COLOR = "#16a34a"

/**
 * Whether the user can open Chat to answer what waits there. Chrome and Edge
 * turn their panel off with simple mode's side panel switch
 * (`syncSidePanelEnabled`), and nothing else reaches Chat; Firefox's sidebar
 * stays.
 */
function canOpenChat(config: Config | null): boolean {
  return config === null || import.meta.env.BROWSER === "firefox" || isSidePanelEnabled(config)
}

/**
 * Shows on the toolbar icon how many conversations have calls that wait for
 * the user to allow them, and nothing when none does: a turn that waits
 * goes on only once the user answers, and they may have closed the side
 * panel. Nothing either while the user cannot open Chat, where a count would
 * stay with nothing to clear it. Called when the background starts, whenever
 * a conversation can have begun or stopped waiting, and when the side panel
 * is turned on or off.
 */
export async function refreshChatBadge(): Promise<void> {
  try {
    const count = canOpenChat(await getLocalConfig()) ? await countWaitingConversations() : 0
    await browser.action.setBadgeText({ text: count > 0 ? String(count) : "" })
    if (count > 0) await browser.action.setBadgeBackgroundColor({ color: BADGE_COLOR })
  } catch (error) {
    log.warn("Could not show how many conversations wait", { error })
  }
}
