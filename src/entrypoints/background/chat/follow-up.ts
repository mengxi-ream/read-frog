import type { ChatFollowUpRequest, ChatPageContext, ChatUIMessage } from "@/utils/chat/types"
import { clipSelection } from "@/utils/chat/page-context"
import { createConversationRecord, writeConversation } from "@/utils/chat/store"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { truncateContextTextForCustomAction } from "@/utils/custom-action-prompt"
import { startChatRunInBackground } from "./runs"

/** The tab a follow-up was asked from, as its message's sender says. */
export interface ChatFollowUpTab {
  id?: number
  title?: string
  url?: string
}

/**
 * The page Chat takes the tab to be on, as the side panel reads the active tab
 * (`useActivePage`): a web page or a file. The browser's own pages, and the
 * extension's, are none: Chat can't read them.
 */
function pageOf(tab: ChatFollowUpTab | undefined): (ChatPageContext & { tabId: number }) | null {
  if (typeof tab?.id !== "number" || !tab.url || !/^(?:https?|file):/i.test(tab.url)) return null
  return { tabId: tab.id, title: tab.title ?? "", url: tab.url }
}

function selectionPart({
  selection,
  paragraph,
}: NonNullable<ChatFollowUpRequest["card"]>): ChatUIMessage["parts"][number] {
  return {
    type: "data-selection",
    data: {
      text: clipSelection(selection),
      ...(paragraph && { paragraph: truncateContextTextForCustomAction(paragraph) }),
    },
  }
}

/**
 * The conversation's first messages, before the question: the user's run of
 * the card on their selection, then the card's answer as the first answer.
 * A card with no answer opens none; its selection goes with the question.
 * Nor is there one for a question a page sent.
 */
export function followUpOpening(
  { card }: ChatFollowUpRequest,
  tabId: number | null,
): ChatUIMessage[] {
  if (!card || card.answer === null) return []
  const { source, name, icon, targetCode, provider, answer, design } = card
  const selection = clipSelection(card.selection)
  return [
    {
      id: getRandomUUID(),
      role: "user",
      metadata: { tabId },
      parts: [
        selectionPart(card),
        { type: "data-cardRun", data: { source, name, ...(icon && { icon }), targetCode } },
      ],
    },
    {
      id: getRandomUUID(),
      role: "assistant",
      metadata: { turn: { status: "done" } },
      parts: [
        {
          type: "data-card",
          data: {
            source,
            name,
            ...(icon && { icon }),
            targetCode,
            selection,
            answer,
            ...(design && { design }),
            provider,
          },
        },
      ],
    },
  ]
}

/** The question, with the page it was asked on and, when no card answer opens the conversation, the selection. */
function followUpQuestion(
  request: ChatFollowUpRequest,
  page: ChatPageContext | null,
): ChatUIMessage {
  const parts: ChatUIMessage["parts"] = [{ type: "text", text: request.question.trim() }]
  if (page) parts.push({ type: "data-page", data: { title: page.title, url: page.url } })
  if (request.card?.answer === null && request.card.selection.trim()) {
    parts.push(selectionPart(request.card))
  }
  return { id: getRandomUUID(), role: "user", parts }
}

/**
 * Starts the conversation a question asked under a selection toolbar card, or
 * by a page, opens in Chat: a new one each time, with the card at its start if
 * there is one, and the question answered as if it were sent from the side
 * panel, about the tab it was asked on. Resolves with the conversation's id
 * once the question is saved in it; the answer goes on in the background
 * (`startChatRunInBackground`).
 */
export async function startChatFollowUp(
  request: ChatFollowUpRequest,
  tab: ChatFollowUpTab | undefined,
): Promise<string> {
  const page = pageOf(tab)
  const tabId = page?.tabId ?? null
  const chatId = getRandomUUID()
  await writeConversation({
    ...createConversationRecord(chatId),
    messages: followUpOpening(request, tabId),
  })
  await startChatRunInBackground({
    type: "send",
    chatId,
    trigger: "submit-message",
    message: followUpQuestion(request, page),
    tabId,
  })
  return chatId
}
