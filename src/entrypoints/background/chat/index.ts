import type { Browser } from "#imports"
import type { ChatActionSubject } from "@/utils/chat/types"
import { storage } from "#imports"
import { chatActionKey } from "@/utils/chat/current-conversation"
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
    if (record) return { id: record.id, messages: record.messages }
    const action = await storage.getItem<ChatActionSubject>(chatActionKey(data.chatId))
    return action ? { id: data.chatId, messages: [], action } : null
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
