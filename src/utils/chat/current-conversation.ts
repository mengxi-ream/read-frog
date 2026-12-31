/**
 * Where the conversation a window's side panel shows is kept, by window, for
 * the browser session (`useCurrentConversation`). The panel keeps the one the
 * user is in. The background puts there one it opens Chat with, such as for a
 * question asked under a selection toolbar card, and the panel follows it.
 */
export function sidePanelChatKey(windowId: number) {
  return `session:sidePanelChat:${windowId}` as const
}

/**
 * The AI action a new conversation was opened for from the options page
 * (`ChatActionSubject`), kept for the browser session: a conversation is saved
 * only with its first message, which takes the action along.
 */
export function chatActionKey(chatId: string) {
  return `session:chatAction:${chatId}` as const
}
