/**
 * Where the conversation a window's side panel shows is kept, by window, for
 * the browser session (`useCurrentConversation`). The panel keeps the one the
 * user is in. The background puts there the conversation that a question
 * asked under a selection toolbar card starts, and the panel follows it.
 */
export function sidePanelChatKey(windowId: number) {
  return `session:sidePanelChat:${windowId}` as const
}

/**
 * The AI action a new conversation was opened for from the options page
 * (`ChatActionSubject`): kept here until the user's first message, which takes
 * it along, as a conversation is saved with its first message.
 */
export function chatActionKey(chatId: string) {
  return `session:chatAction:${chatId}` as const
}
