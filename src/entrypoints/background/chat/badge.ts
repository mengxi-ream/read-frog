import { browser } from "#imports"
import { countWaitingConversations } from "@/utils/chat/store"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("background/chat/badge")

/** A color the white count reads against, on a light toolbar and a dark one. */
const BADGE_COLOR = "#16a34a"

/**
 * Shows on the toolbar icon how many conversations have calls that wait for
 * the user to allow them, and nothing when none does: a turn that waits
 * goes on only once the user answers, and they may have closed the side
 * panel. Called when the background starts, and whenever a conversation can
 * have begun or stopped waiting.
 */
export async function refreshChatBadge(): Promise<void> {
  try {
    const count = await countWaitingConversations()
    await browser.action.setBadgeText({ text: count > 0 ? String(count) : "" })
    if (count > 0) await browser.action.setBadgeBackgroundColor({ color: BADGE_COLOR })
  } catch (error) {
    log.warn("Could not show how many conversations wait", { error })
  }
}
