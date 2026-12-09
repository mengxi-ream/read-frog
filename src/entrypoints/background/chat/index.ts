import type { Browser } from "#imports"
import { deleteConversation, listConversations, readConversation } from "@/utils/chat/store"
import { CHAT_PORT_NAME } from "@/utils/chat/types"
import { onMessage } from "@/utils/message"
import { handleChatPort, setChatBackgroundReady, stopChatRun } from "./runs"

export function setupChatMessageHandlers(backgroundReady: () => Promise<unknown>): void {
  setChatBackgroundReady(backgroundReady)

  onMessage("chatLoad", async ({ data }) => {
    const record = await readConversation(data.chatId)
    return record ? { id: record.id, messages: record.messages, lastError: record.lastError } : null
  })

  onMessage("chatList", async () => await listConversations())

  onMessage("chatStop", async ({ data }) => await stopChatRun(data.chatId))

  onMessage("chatDelete", async ({ data }) => {
    // A turn still running would save the conversation again after it is gone.
    await stopChatRun(data.chatId)
    await deleteConversation(data.chatId)
  })
}

/** Takes the port if it is Chat's, and says whether it was. */
export function dispatchChatPort(port: Browser.runtime.Port): boolean {
  if (port.name !== CHAT_PORT_NAME) return false
  handleChatPort(port)
  return true
}
