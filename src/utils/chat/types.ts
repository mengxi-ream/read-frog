import type { LanguageTag } from "@read-frog/definitions"
import type { UIMessage, UIMessageChunk } from "ai"
import type { AnalyticsFailureReason } from "@/types/analytics"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { ChatActionVersion } from "@/utils/chat/action-version"
import type { ToolEffect } from "@/utils/chat/permissions"
import type { ErrorAction } from "@/utils/error-action"

/** The page a message was sent from, as the side panel read it off the active tab. */
export interface ChatPageContext {
  title: string
  url: string
}

/** The text selected on that page that went with the message. */
export interface ChatSelectionContext {
  text: string
  /**
   * The paragraph it is in, where the card it was taken from had it: what an
   * AI action is tried with. The model is not given it.
   */
  paragraph?: string
}

/**
 * A word or phrase the user marked on that page with annotation, or what they marked with a page
 * of readfrog.app's own pen, as a message takes it.
 */
export interface ChatHighlight {
  /** The text as it was marked. */
  text: string
  /**
   * The meaning the page showed under it, or in a list of its own as a page of readfrog.app does,
   * from selection translation's provider. None for a mark such a page wants no meaning of, as a
   * passage or a word before the answers are checked, while it was still on its way, where it
   * could not be had, or where the lines had no room for one and no list has it.
   */
  shown?: string
  /**
   * The sentence it is in, as the page has it. Empty for a passage: more than a word or short
   * phrase, marked with a page of readfrog.app's own pen.
   */
  sentence: string
}

/** The highlights a message was sent with, in the order the page gave them (`clipHighlights`). */
export interface ChatHighlightsContext {
  items: ChatHighlight[]
  /** How many more the page had than the message had room for. */
  omitted?: number
}

/** A highlight as the page tells the side panel of it, with the id it has on the page. */
export interface PageHighlight extends ChatHighlight {
  id: string
}

/** A card of the selection toolbar: its translation, or one of its AI actions. */
export type ChatCardSource = { kind: "translation" } | { kind: "action"; actionId: string }

/**
 * On a user's message: the selection toolbar card they ran on the text they
 * selected, which a question asked under the card goes on from (`ChatCard`).
 */
export interface ChatCardRun {
  source: ChatCardSource
  /** The card's name as it showed it: Translation, or the action's name. */
  name: string
  /** The action's icon, an Iconify name; none for the translation. */
  icon?: string
  /** The language the card answers in. */
  targetCode: LanguageTag
}

/** On an answer: the card's answer, as the card showed it. */
export interface ChatCard extends ChatCardRun {
  /** The text the card ran on. */
  selection: string
  /** The translation, or the action's fields by name. */
  answer: string | Record<string, unknown>
  /**
   * The action's parts and look, to draw the answer with: the action itself
   * can change since, in this very conversation.
   */
  design?: Pick<SelectionToolbarCustomAction, "outputSchema" | "layout">
  /** The display name of the model or service that wrote the answer. */
  provider: string
}

/**
 * On a user's message: the AI action they opened Chat to change, or that they
 * opened it for a new one, from the options page. Before that message, it is
 * read from beside the empty conversation (`chatActionKey`).
 */
export type ChatActionSubject =
  | { kind: "change"; actionId: string; name: string; icon: string }
  | { kind: "new" }

/**
 * A question asked under a selection toolbar card, for Chat to answer in a new
 * conversation that starts with the card. The card's answer is null when it
 * has none to hand over, as when it failed: the question then goes with the
 * selected text only. With no card, the question a page of readfrog.app sent
 * from a button of its own.
 */
export interface ChatFollowUpRequest {
  question: string
  card?: Omit<ChatCard, "answer"> & {
    answer: ChatCard["answer"] | null
    /** The paragraph the selection is in. */
    paragraph?: string
  }
}

/**
 * Whether the follow-up was sent, and whether the side panel shows it now. Not
 * shown, as where the page can't show the panel, the answer waits in the
 * conversation the panel opens on next.
 */
export type ChatFollowUpResult = { ok: true; shown: boolean } | { ok: false }

/**
 * Whether Chat was opened, for the page's highlights from annotation mode's
 * pill or for an AI action from the options page, and whether the side panel
 * shows it now. Not shown, it waits as the conversation the panel opens on
 * next, as a follow-up does.
 */
export type ChatHighlightsOpenResult = ChatFollowUpResult

/**
 * An image the user sent with a message. The message holds only this: the
 * image itself is kept apart, under `id` (`chatImage`), and read back for each
 * turn that sends it. The panel scaled and encoded it before it was kept
 * (`prepareChatImage`), so it is never larger than a step needs.
 */
export interface ChatImageData {
  id: string
  mediaType: string
  width: number
  height: number
  /** Bytes, as kept. */
  bytes: number
}

/**
 * A place in an answer from which the model is given less than was said
 * before it (`projectContext`). Nothing is removed from the conversation: the
 * panel goes on showing every message, and an answer written again without
 * the record is given all of it once more.
 *
 * `running` while the model writes a summary. Done with no `kind`, the record
 * says nothing: no summary was written, or the one written was not kept.
 * - `summary`: the model is given `summary` in place of every message before
 *   the one `keptFrom` names.
 * - `trimmed`: the large tool results and the images of the turns before the
 *   one it was written in are left out.
 * - `state`: only what the provider attached to its earlier answers is left
 *   out, which the panel never showed.
 * - `images`: the images of the messages before it are left out, the question
 *   it answers included. The user asked for it, after a model could not take them.
 */
export interface ChatCompactionData {
  state: "running" | "done"
  kind?: "summary" | "trimmed" | "state" | "images"
  summary?: string
  /** With a summary: the id of the first message still given as it was said. */
  keptFrom?: string
}

// A type, not an interface: the AI SDK takes the data parts as a record, which
// an interface is not, and an index signature would leave each part's data unknown.
// eslint-disable-next-line typescript/consistent-type-definitions
export type ChatDataParts = {
  page: ChatPageContext
  selection: ChatSelectionContext
  highlights: ChatHighlightsContext
  image: ChatImageData
  compaction: ChatCompactionData
  cardRun: ChatCardRun
  card: ChatCard
  action: ChatActionSubject
}

/** A failed turn, as it is kept with its answer and shown under it. */
export interface ChatErrorPayload {
  message: string
  /** What the user can do about it, when the background knows. */
  action?: ErrorAction
  reason?: AnalyticsFailureReason
  /** A failed Built-in AI call's id on the server, for the user to quote in a report. */
  builtInAiRequestId?: string
  /**
   * The model could not take the images it was sent: the turn can be tried
   * again without them (`dropImages`).
   */
  imagesRefused?: boolean
}

/**
 * Why a turn failed, as far as it decides what the user can do next:
 * - `error`: a step broke off, or could not be sent;
 * - `cut_off`: the model stopped on its output limit or a filter;
 * - `full`: the conversation no longer fits what a step may carry;
 * - `steps`: the turn took every step one may;
 * - `interrupted`: the browser stopped the background while the turn ran.
 */
export type ChatFailureKind = "error" | "cut_off" | "full" | "steps" | "interrupted"

/**
 * How the turn an answer belongs to stands. Only the background changes it.
 * `waiting`: calls of the answer wait for the user to allow them, and the
 * turn goes on once they have answered (`decide`).
 */
export type ChatTurnState =
  | { status: "running" }
  | { status: "waiting" }
  | { status: "done" }
  | { status: "stopped" }
  | { status: "failed"; kind: ChatFailureKind; error: ChatErrorPayload }

export interface ChatMessageMetadata {
  /** On a user's message: the tab it was sent from; null when it came without its page. */
  tabId?: number | null
  /** On a user's message: the user's own date when they sent it, as YYYY-MM-DD. */
  date?: string
  /** On an answer: the display name of the model that wrote it. */
  model?: string
  /** On an answer: how its turn stands. An answer kept without one is over. */
  turn?: ChatTurnState
  /** On an answer: the `contextFingerprint` it was written under. */
  fingerprint?: string
  /**
   * On an answer: the `tokenScale` of the last step its model finished and
   * counted, by `ChatModel.key`. One model's count says nothing of another's.
   */
  tokenScale?: { model: string; scale: number }
}

export type ChatUIMessage = UIMessage<ChatMessageMetadata, ChatDataParts>
export type ChatUIMessageChunk = UIMessageChunk<ChatMessageMetadata, ChatDataParts>

/**
 * What the user is shown of a call that waits for them, kept as its
 * approval's `descriptor`. The background works it out from the call's own
 * arguments and the user's own data, never from what the model wrote about
 * the call: a page can talk a model into a call, and the user is to see what
 * the call would do. A tool nothing here knows how to read is shown by its
 * arguments.
 */
export interface ChatCallPreview {
  /** The notebook the call acts in. */
  notebase?: string
  /** The notes it acts on, as their notebook shows them. */
  notes?: { term: string; detail?: string }[]
  /** How many notes it acts on past the ones listed. */
  more?: number
  /** What it changes in its notes, field by field. */
  changes?: { term: string; field: string; before: string; after: string }[]
  /** Its arguments, one a row. */
  args?: { name: string; value: string }[]
}

/** One of the tools Chat can give its model, as the options page lists it. */
export interface ChatToolSummary {
  name: string
  /** The title the server sent with one of its tools. */
  title?: string
  effect: ToolEffect
  /**
   * The page's own tool, one that reaches the web, one for the user's AI
   * actions, or one of the notebook tools the server offers.
   */
  source: "page" | "web" | "action" | "notebook"
}

export interface ChatToolCatalog {
  tools: ChatToolSummary[]
  /** Whether the notebook tools could not be listed: Read Frog's API did not answer. */
  notebooksUnreachable: boolean
}

/** The user's answer to one call that waited for them. */
export interface ChatCallDecision {
  approvalId: string
  approved: boolean
}

/** A page a web search found, as the panel lists it under the search. */
export interface ChatWebSource {
  title: string
  url: string
}

/**
 * What every Chat tool returns: the text the model reads, and whether the call
 * failed. The rest is for the panel, which shows it with the call; the model
 * reads only `text` (`toToolModelOutput`).
 */
export interface ChatToolOutput {
  text: string
  isError?: boolean
  /** The pages a web search found, listed under it. */
  sources?: ChatWebSource[]
  /** What the user can do about a failed call, such as upgrading, as a button under it. */
  action?: ErrorAction
  /**
   * The sites a call could not read because the extension may not, as the
   * origin pattern the browser asks the user to allow (`https://example.com/*`).
   */
  siteAccess?: string
  /**
   * The call worked and found nothing to give: a video without captions, a
   * page without text, a search without results. The panel shows it as that,
   * not as a failure. The model never sees it: it reads `text` as `isError`
   * says.
   */
  outcome?: "empty"
  /** The version of an AI action a call made, which the user can save from its card. */
  version?: ChatActionVersion
}

export const CHAT_PORT_NAME = "chat"

interface ChatSendBase {
  type: "send"
  chatId: string
}

export type ChatSendRequest =
  | (ChatSendBase & {
      trigger: "submit-message"
      message: ChatUIMessage
      /** The tab whose page the message is about; null when the user left the page out. */
      tabId: number | null
    })
  /** Answer the last user message again, dropping every answer it already has. */
  | (ChatSendBase & { trigger: "regenerate-message" })
  /**
   * Go on with a turn that failed, in a new answer after the failed one: the
   * tools the turn has run are not run again. With `dropImages`, the model is
   * no longer sent the images of the conversation so far.
   */
  | (ChatSendBase & { trigger: "continue"; dropImages?: boolean })
  /**
   * Go on with a turn that waits for the user, in the answer it waits in: the
   * calls allowed run, the others do not, and the model is called again.
   */
  | (ChatSendBase & { trigger: "decide"; decisions: ChatCallDecision[] })

export type ChatPortRequest =
  | ChatSendRequest
  /** Attach to a turn that is running, or just ended, for this conversation. */
  | { type: "reconnect"; chatId: string }
  | { type: "ping" }

export type ChatPortResponse =
  | { type: "chunk"; chunk: ChatUIMessageChunk }
  /** The turn is over, however it ended: its answer says how (`ChatTurnState`). */
  | { type: "end" }
  /** The turn could not be run at all, so no answer says why. */
  | { type: "error"; error: ChatErrorPayload }
  /** Answer to `reconnect` when no turn is there to attach to. */
  | { type: "idle" }

/** A conversation as the side panel loads it. */
export interface ChatConversationSnapshot {
  id: string
  messages: ChatUIMessage[]
  /** With no message yet: the AI action the user opened it for. */
  action?: ChatActionSubject
}

export interface ChatConversationSummary {
  id: string
  title: string
  updatedAt: number
  /** Whether its last answer waits for the user to allow its calls. */
  waiting: boolean
}

/** How the turn of the conversation's last answer stands; none before the first answer. */
export function lastTurnOf(messages: readonly ChatUIMessage[]): ChatTurnState | undefined {
  const last = messages.at(-1)
  if (last?.role !== "assistant") return undefined
  return last.metadata?.turn ?? { status: "done" }
}
