import type { UserModelMessage } from "ai"
import type {
  ChatHighlight,
  ChatHighlightsContext,
  ChatImageData,
  ChatPageContext,
  ChatSelectionContext,
  ChatUIMessage,
} from "./types"
import { MAX_ANNOTATION_TEXT_LENGTH } from "@/utils/constants/selection"
import { truncateText } from "@/utils/truncate-text"
import { actionSubjectText, cardRunText } from "./card"
import { LEFT_OUT_IMAGE_NOTES } from "./images"

/** The most of a selection a message carries, and of its highlights all told. */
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

function highlightSize({ text, shown, sentence }: ChatHighlight): number {
  return text.length + (shown?.length ?? 0) + sentence.length
}

/**
 * The highlights a message carries: in the order given, as many as fit in the
 * room a selection has, `CHAT_SELECTION_MAX_CHARS`. The rest are counted, with
 * `omitted`, those already left out.
 */
export function clipHighlights(
  items: readonly ChatHighlight[],
  omitted = 0,
): ChatHighlightsContext {
  const kept: ChatHighlight[] = []
  let size = 0
  for (const item of items) {
    size += highlightSize(item)
    if (size > CHAT_SELECTION_MAX_CHARS) break
    kept.push(item)
  }
  const left = omitted + items.length - kept.length
  return left > 0 ? { items: kept, omitted: left } : { items: kept }
}

/**
 * The highlights a message came with as Chat keeps them, from whatever the
 * panel sent: only what each highlight has, and no more than a message takes.
 * Null for none.
 */
export function toChatHighlights(data: unknown): ChatHighlightsContext | null {
  const { items, omitted } = (data ?? {}) as { items?: unknown; omitted?: unknown }
  const highlights = (Array.isArray(items) ? items : []).flatMap((item): ChatHighlight[] => {
    const { text, shown, sentence } = (item ?? {}) as Record<string, unknown>
    if (typeof text !== "string" || !text.trim() || typeof sentence !== "string") return []
    return [{ text, ...(typeof shown === "string" && shown.trim() && { shown }), sentence }]
  })
  const left = typeof omitted === "number" && omitted > 0 ? Math.floor(omitted) : 0
  if (highlights.length === 0 && left === 0) return null
  return clipHighlights(highlights, left)
}

// A highlight's sentence that closed its element or the block would pass what
// follows it as the user's own words.
const HIGHLIGHT_CLOSE = /<\s*\/\s*(highlights?)\s*>/gi

function highlightsBlock({ items, omitted }: ChatHighlightsContext): string {
  const lines = items.map(({ text, shown, sentence }) => {
    // JSON strings, as the page's title is given. A passage has no sentence around it: it is
    // given whole, in the sentence's place.
    const attributes = sentence
      ? [` text=${JSON.stringify(oneLine(text, MAX_ANNOTATION_TEXT_LENGTH))}`]
      : []
    if (shown)
      attributes.push(` shown=${JSON.stringify(oneLine(shown, MAX_ANNOTATION_TEXT_LENGTH))}`)
    const inner = oneLine(sentence || text, CHAT_SELECTION_MAX_CHARS).replace(
      HIGHLIGHT_CLOSE,
      "<\\/$1>",
    )
    return `<highlight${attributes.join("")}>${inner}</highlight>`
  })
  if (omitted) lines.push(`[${omitted} more not included: the message had no room for them]`)
  return `<highlights>\n${lines.join("\n")}\n</highlights>`
}

export type UserContentPart = Exclude<UserModelMessage["content"], string>[number]

/**
 * A user's message as the model reads it: the images they attached, what they
 * typed, after the AI action it is about when they opened Chat for one, or the
 * selection toolbar card they ran, then their date, the page they were on,
 * what they had selected there and what they had marked on it.
 * Images come first, as Anthropic advises. Each is given as `image` makes it:
 * the image, or a line in its place. The page, the selection and the
 * highlights ride on the message, not in the system prompt: a prompt that
 * changed with the page could not be served from a provider's prompt cache.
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
    else if (part.type === "data-action") typed.unshift(actionSubjectText(part.data))
    else if (part.type === "data-cardRun") typed.push(cardRunText(part.data))
    else if (part.type === "data-image") images.push(image(part.data))
    else if (part.type === "data-page") context.push(pageTag(part.data))
    else if (part.type === "data-selection") context.push(selectionBlock(part.data))
    else if (part.type === "data-highlights") context.push(highlightsBlock(part.data))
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
