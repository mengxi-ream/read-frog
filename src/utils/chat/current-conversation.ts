/**
 * Where the conversation a window's side panel shows is kept, by window, for
 * the browser session (`useCurrentConversation`). The panel keeps the one the
 * user is in. The background puts there the conversation that a question
 * asked under a selection toolbar card starts, and the panel follows it.
 */
export function sidePanelChatKey(windowId: number) {
  return `session:sidePanelChat:${windowId}` as const
}
