import type { ChatActionSubject } from "@/utils/chat/types"
import { atom, useAtom, useAtomValue } from "jotai"
import { toastManager } from "@/components/ui/base-ui/toast"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { hasBrowserSidePanel, isSidePanelEnabled } from "@/utils/side-panel"

const log = createLogger("options/custom-actions/chat")

/** The browser says it has a panel, but did not open it, as 360's browsers don't. */
const chatRefusedAtom = atom(false)

/**
 * Opens Chat beside this page, to change an AI action or make one. Null where
 * it can't open: only the browser's own panel shows beside a page of the
 * extension. The page then offers what it does without Chat. Resolves with
 * whether Chat opened.
 *
 * Call it before anything is awaited: Chrome and Edge open the panel only
 * while the click that asked for it is being handled.
 */
export function useChatForAction(): ((subject: ChatActionSubject) => Promise<boolean>) | null {
  const sidePanel = useAtomValue(configFieldsAtomMap.sidePanel)
  const [refused, setRefused] = useAtom(chatRefusedAtom)
  if (refused || !hasBrowserSidePanel() || !isSidePanelEnabled({ sidePanel })) return null

  return async (subject) => {
    try {
      const result = await sendMessage("openChatForAction", { subject })
      if (result.ok && result.shown) return true
    } catch (error) {
      log.warn("Could not ask for Chat to be opened", { error })
    }
    setRefused(true)
    toastManager.add({
      type: "error",
      title: i18n.t("options.selectionToolbar.customActions.form.chat.unavailable"),
    })
    return false
  }
}
