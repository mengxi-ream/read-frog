import type { UserModelMessage } from "ai"
import type { ChatImageData, ChatPageContext, ChatSelectionContext, ChatUIMessage } from "./types"
import { truncateText } from "@/utils/truncate-text"
import { cardRunText } from "./card"
import { LEFT_OUT_IMAGE_NOTES } from "./images"

/** The most of a selection a message carries. */
export const CHAT_SELECTION_MAX_CHARS = 8_000
const PAGE_TITLE_MAX_CHARS = 200
const PAGE_URL_MAX_CHARS = 500

function oneLine(text: string, maxChars: number): string {
  return truncateText(text.replace(/\s+/g, " ").trim(), maxChars)
}

export function clipSelection(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > CHAT_SELECTION_MAX_CHARS
    ? `${truncateText(trimmed, CHAT_SELECTION_MAX_CHARS)}…`
    : trimmed
}

function pageTag(page: ChatPageContext): string {
  // JSON strings: a title may hold quotes and angle brackets of its own.
  return `<page title=${JSON.stringify(oneLine(page.title, PAGE_TITLE_MAX_CHARS))} url=${JSON.stringify(oneLine(page.url, PAGE_URL_MAX_CHARS))} />`
}

function selectionBlock(selection: ChatSelectionContext): string {
  // Text that closed the block itself would pass what follows it as the user's own words.
  const text = clipSelection(selection.text).replace(/<\s*\/\s*selection\s*>/gi, "<\\/selection>")
  return `<selection>\n${text}\n</selection>`
}

export type UserContentPart = Exclude<UserModelMessage["content"], string>[number]

/**
 * A user's message as the model reads it: the images they attached, what they
 * typed or the selection toolbar card they ran, then their date, the page they
 * were on and what they had selected there. Images come first, as Anthropic
 * advises. Each is given as `image` makes it: the image, or a line in its
 * place. The page and the selection ride on the message, not in the system
 * prompt: a prompt that changed with the page could not be served from a
 * provider's prompt cache.
 */
export function toUserModelMessage(
  message: ChatUIMessage,
  image: (data: ChatImageData) => UserContentPart = () => ({
    type: "text",
    text: LEFT_OUT_IMAGE_NOTES.missing,
  }),
): UserModelMessage {
  const images: UserContentPart[] = []
  const typed: string[] = []
  const context: string[] = []
  // What "today" and "the latest" mean to the user, for a search above all.
  const date = message.metadata?.date
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date))
    context.push(`<date>${date}</date>`)
  for (const part of message.parts) {
    if (part.type === "text") typed.push(part.text)
    else if (part.type === "data-cardRun") typed.push(cardRunText(part.data))
    else if (part.type === "data-image") images.push(image(part.data))
    else if (part.type === "data-page") context.push(pageTag(part.data))
    else if (part.type === "data-selection") context.push(selectionBlock(part.data))
  }

  const text = typed.join("\n")
  // A message of images alone has no text: providers refuse an empty text block.
  const content: UserContentPart[] = [
    ...images,
    ...(text !== "" || images.length === 0 ? [{ type: "text" as const, text }] : []),
  ]
  if (context.length > 0) content.push({ type: "text", text: context.join("\n") })
  return { role: "user", content }
}

/** What the user typed, for a conversation's title. */
export function getMessageText(message: ChatUIMessage): string {
  return message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
    .trim()
}
