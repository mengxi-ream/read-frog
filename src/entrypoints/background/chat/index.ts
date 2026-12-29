import type { Browser } from "#imports"
import { deleteConversation, listConversations, readConversation } from "@/utils/chat/store"
import { CHAT_PORT_NAME } from "@/utils/chat/types"
import { onMessage } from "@/utils/message"
import { refreshChatBadge } from "./badge"
import { handleChatPort, isChatRunning, setChatBackgroundReady, stopChatRun } from "./runs"
import { listChatTools } from "./tool-permissions"
import { readSettledConversation } from "./turn"

export function setupChatMessageHandlers(backgroundReady: () => Promise<unknown>): void {
  setChatBackgroundReady(backgroundReady)
  // The badge is the browser's until the background sets it again.
  void refreshChatBadge()

  onMessage("chatLoad", async ({ data }) => {
    // This message can be the one that starts the background. Ending a turn
    // writes its error in the user's language, and i18next gives "" for every
    // key until the background has set it up.
    await backgroundReady()
    // With no turn running, an answer that says it is being written is one
    // the browser cut short, and is ended before it is shown.
    const record = isChatRunning(data.chatId)
      ? await readConversation(data.chatId)
      : await readSettledConversation(data.chatId)
    return record ? { id: record.id, messages: record.messages } : null
  })

  onMessage("chatList", async () => await listConversations())

  onMessage("chatStop", async ({ data }) => await stopChatRun(data.chatId))

  onMessage("chatDelete", async ({ data }) => {
    // A turn still running would save the conversation again after it is gone.
    await stopChatRun(data.chatId)
    await deleteConversation(data.chatId)
    await refreshChatBadge()
  })

  onMessage("chatTools", async () => await listChatTools())
}

/** Takes the port if it is Chat's, and says whether it was. */
export function dispatchChatPort(port: Browser.runtime.Port): boolean {
  if (port.name !== CHAT_PORT_NAME) return false
  handleChatPort(port)
  return true
}
