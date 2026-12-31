import { i18n } from "@/utils/i18n"

// The server sends a title with every tool, in English only. These are the
// tools this version has a title for in the user's language.
const TITLE_KEYS = {
  list_notebases: "listNotebases",
  get_notebase_schema: "getNotebaseSchema",
  list_notes: "listNotes",
  get_note: "getNote",
  list_cards: "listCards",
  get_card: "getCard",
  get_study_stats: "getStudyStats",
  get_review_backlog: "getReviewBacklog",
  list_review_history: "listReviewHistory",
  get_study_settings: "getStudySettings",
  create_notebase: "createNotebase",
  create_notes: "createNotes",
  update_notes: "updateNotes",
  delete_notes: "deleteNotes",
  set_card_suspended: "setCardSuspended",
  record_review: "recordReview",
  undo_review: "undoReview",
} as const

/**
 * What a call of one of the server's tools is called in the panel. A tool the
 * server added after this version shows the title the server sent.
 */
export function notebookToolTitle(toolName: string, serverTitle: string | undefined): string {
  if (Object.hasOwn(TITLE_KEYS, toolName)) {
    const key = TITLE_KEYS[toolName as keyof typeof TITLE_KEYS]
    return i18n.t(`sidePanel.chat.tools.notebook.${key}`)
  }
  return serverTitle ?? toolName.replaceAll("_", " ")
}

/** What any of Chat's tools is called, the page's own, the web's and the AI actions' among them. */
export function chatToolTitle(toolName: string, serverTitle: string | undefined): string {
  if (toolName === "read_page") return i18n.t("sidePanel.chat.tools.page.readPage")
  if (toolName === "read_transcript") return i18n.t("sidePanel.chat.tools.page.readTranscript")
  if (toolName === "read_url") return i18n.t("sidePanel.chat.tools.web.readUrl")
  if (toolName === "web_search") return i18n.t("sidePanel.chat.tools.web.webSearch")
  if (toolName === "read_actions") return i18n.t("sidePanel.chat.tools.action.readActions")
  if (toolName === "draft_action") return i18n.t("sidePanel.chat.tools.action.draftAction")
  return notebookToolTitle(toolName, serverTitle)
}
