import { i18n } from "@/utils/i18n"
import { isVideoPageUrl } from "@/utils/subtitles/video-page-url"

/** What a page is, as far as what to ask about it goes. */
export type ChatPageKind = "video" | "page"

/** What the panel knows when a conversation is empty, which decides what it offers to ask. */
export interface ChatSuggestionContext {
  /** The page the message would go with, if Chat can read it; null otherwise. */
  page: ChatPageKind | null
  /** The text the message would go with, "" for none. */
  selection: string
  /** How many of the page's highlights the message would go with are words, not passages. */
  highlightedWords: number
  /** Whether the user is signed in, which the notebook tools need. */
  signedIn: boolean
}

export interface ChatSuggestion {
  id: ChatSuggestionId
  /** What is sent when it is picked, as written: in the panel's language. */
  text: string
}

/** The most suggestions shown at once. */
export const CHAT_SUGGESTIONS_SHOWN = 4

const TERM_MAX_WORDS = 3
const TERM_MAX_CHARS = 40

/** What a page at `url` is, from its address alone. */
export function chatPageKind(url: string): ChatPageKind {
  return isVideoPageUrl(url) ? "video" : "page"
}

/**
 * The selection, when it is a word or a short phrase to be named in a
 * suggestion; null for anything longer, which is named "the text I selected".
 * Words are counted as the browser splits them, so a run of Chinese or
 * Japanese is counted by its words, not as one.
 */
export function selectedTerm(selection: string): string | null {
  const text = selection.trim()
  if (!text || text.length > TERM_MAX_CHARS || /[\r\n]/.test(text)) return null
  let words = 0
  for (const segment of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)) {
    if (segment.isWordLike) words += 1
  }
  return words > 0 && words <= TERM_MAX_WORDS ? text : null
}

interface ChatSuggestionEntry {
  id: string
  /** What it says in this context, or null where it is not offered. */
  text: (context: ChatSuggestionContext) => string | null
}

const onTerm =
  (key: "defineTerm" | "saveTerm") =>
  ({ selection }: ChatSuggestionContext): string | null => {
    const term = selectedTerm(selection)
    return term === null ? null : i18n.t(`sidePanel.chat.suggestions.${key}`, [term])
  }

const onPassage =
  (key: "explainSelection" | "simplifySelection") =>
  ({ selection }: ChatSuggestionContext): string | null =>
    selection.trim() && selectedTerm(selection) === null
      ? i18n.t(`sidePanel.chat.suggestions.${key}`)
      : null

const onHighlights =
  (key: "saveHighlights" | "explainHighlights" | "quizHighlights") =>
  ({ highlightedWords }: ChatSuggestionContext): string | null => {
    if (highlightedWords === 0) return null
    return highlightedWords === 1
      ? i18n.t(`sidePanel.chat.suggestions.${key}One`)
      : i18n.t(`sidePanel.chat.suggestions.${key}Other`, [highlightedWords])
  }

const onPage =
  (
    kind: ChatPageKind,
    key: "summarize" | "keyWords" | "quizPage" | "summarizeVideo" | "videoWords" | "quizVideo",
  ) =>
  ({ page }: ChatSuggestionContext): string | null =>
    page === kind ? i18n.t(`sidePanel.chat.suggestions.${key}`) : null

/**
 * Every suggestion, in the order they are offered: what the user selected
 * first, then the words they highlighted, then the page, then their notebooks. The first
 * `CHAT_SUGGESTIONS_SHOWN` that apply are shown. A new suggestion is an entry
 * here and its text in the locales; a new kind of page is a `ChatPageKind`
 * that `chatPageKind` tells apart.
 */
const CHAT_SUGGESTIONS = [
  { id: "defineTerm", text: onTerm("defineTerm") },
  {
    id: "saveTerm",
    text: (context) => (context.signedIn ? onTerm("saveTerm")(context) : null),
  },
  { id: "explainSelection", text: onPassage("explainSelection") },
  { id: "simplifySelection", text: onPassage("simplifySelection") },
  {
    id: "saveHighlights",
    text: (context) => (context.signedIn ? onHighlights("saveHighlights")(context) : null),
  },
  { id: "explainHighlights", text: onHighlights("explainHighlights") },
  { id: "quizHighlights", text: onHighlights("quizHighlights") },
  { id: "summarizeVideo", text: onPage("video", "summarizeVideo") },
  { id: "videoWords", text: onPage("video", "videoWords") },
  { id: "quizVideo", text: onPage("video", "quizVideo") },
  { id: "summarizePage", text: onPage("page", "summarize") },
  { id: "pageWords", text: onPage("page", "keyWords") },
  { id: "quizPage", text: onPage("page", "quizPage") },
  {
    id: "quizSavedWords",
    text: ({ signedIn }) => (signedIn ? i18n.t("sidePanel.chat.suggestions.reviewNotes") : null),
  },
] as const satisfies readonly ChatSuggestionEntry[]

export type ChatSuggestionId = (typeof CHAT_SUGGESTIONS)[number]["id"]

/** What to offer to ask first, in this context. */
export function pickChatSuggestions(context: ChatSuggestionContext): ChatSuggestion[] {
  const picked: ChatSuggestion[] = []
  for (const entry of CHAT_SUGGESTIONS) {
    const text = entry.text(context)
    if (text !== null) picked.push({ id: entry.id, text })
    if (picked.length === CHAT_SUGGESTIONS_SHOWN) break
  }
  return picked
}
