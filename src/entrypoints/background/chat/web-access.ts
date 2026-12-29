import { getLocalConfig } from "@/utils/config/storage"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("background/chat/web-access")

/** What a web tool answers while the user has web access off. */
export const WEB_ACCESS_OFF_NOTE =
  "Web access is off: the user turned it off for Chat with the Web access switch in the + menu at the bottom left of the message box, so nothing on the web was reached. Tell them that they can turn it on there, and answer from what you know where you can."

/**
 * Whether the user lets Chat reach the web, read each time a web tool is
 * called: turned off during an answer, the next call reaches nothing. A turn
 * has the web tools either way, and so the same tools and the same system
 * prompt whichever way it is set. Without them, a model that had read pages
 * earlier in the conversation called them anyway, and then told the user that
 * it had no way to reach the web, without a word of the setting.
 *
 * Off when it cannot be read: nothing reaches the web that the user may have
 * turned off.
 */
export async function webAccessOn(): Promise<boolean> {
  try {
    return (await getLocalConfig())?.chat.webAccess !== false
  } catch (error) {
    log.warn("Could not read whether Chat may reach the web", { error })
    return false
  }
}
