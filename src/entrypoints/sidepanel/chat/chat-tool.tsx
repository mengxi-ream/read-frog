import type { ReactNode } from "react"
import type { ChatRequestMetadata } from "./transport"
import type { ActivePage } from "./use-active-page"
import type { ChatConversationSnapshot, ChatErrorPayload, ChatUIMessage } from "@/utils/chat/types"
import { useChat } from "@ai-sdk/react"
import { IconEdit, IconMessageCircle } from "@tabler/icons-react"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/base-ui/empty"
import { lastTurnOf } from "@/utils/chat/types"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"
import { SidePanelToolHeader } from "../components/tool-header"
import { ChatComposer } from "./chat-composer"
import { ChatHistory } from "./chat-history"
import { ChatMessages } from "./chat-messages"
import { ChatReviewSummary } from "./review-summary"
import { ChatTurnError, portChatTransport } from "./transport"
import { useActivePage, usePageSelection } from "./use-active-page"
import { useConversationSnapshot, useCurrentConversation } from "./use-conversation"

const log = createLogger("sidepanel/chat")

function toFailure(error: Error | undefined): ChatErrorPayload | null {
  if (!error) return null
  return error instanceof ChatTurnError ? error.payload : { message: error.message }
}

/** What to ask first, sent as written: in the language the panel is in. */
function ChatSuggestions({
  hasPage,
  hasSelection,
  onPick,
  summary,
}: {
  hasPage: boolean
  hasSelection: boolean
  onPick: (text: string) => void
  /** Chat's review summary, above the rest. */
  summary?: ReactNode
}) {
  const suggestions = [
    hasSelection && i18n.t("sidePanel.chat.suggestions.explainSelection"),
    hasPage && i18n.t("sidePanel.chat.suggestions.summarize"),
    hasPage && i18n.t("sidePanel.chat.suggestions.keyWords"),
    i18n.t("sidePanel.chat.suggestions.reviewNotes"),
  ].filter((suggestion): suggestion is string => typeof suggestion === "string")

  return (
    <Empty className="px-4">
      {summary}
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <IconMessageCircle className="size-6" />
        </EmptyMedia>
        <EmptyTitle>{i18n.t("sidePanel.chat.empty.title")}</EmptyTitle>
        <EmptyDescription>{i18n.t("sidePanel.chatDescription")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="gap-2">
        {suggestions.map((suggestion) => (
          <Button
            key={suggestion}
            variant="outline"
            className="h-auto w-full justify-start py-1.5 text-left font-normal whitespace-normal"
            onClick={() => onPick(suggestion)}
          >
            {suggestion}
          </Button>
        ))}
      </EmptyContent>
    </Empty>
  )
}

/**
 * One conversation, from the moment the background's copy of it is read. The
 * turns run in the background: this shows what they stream, and attaches again
 * to one still running when the panel comes back (`resume`). The conversation
 * is the background's: once a turn is over, what it kept is what is shown.
 */
function ChatSession({
  chatId,
  snapshot,
  page,
  shown,
  onNewChat,
}: {
  chatId: string
  snapshot: ChatConversationSnapshot | null
  page: ActivePage | null
  /** Whether Chat is on screen, for the review summary's count. */
  shown: boolean
  onNewChat: () => void
}) {
  const [pageAttached, setPageAttached] = useState(true)
  const pageSelection = usePageSelection(page)
  // A selection goes with one message: once sent or taken off, it stays off
  // until the user selects something else.
  const [usedSelection, setUsedSelection] = useState("")
  const selection = pageSelection === usedSelection ? "" : pageSelection

  const attachedPage = pageAttached ? page : null

  /** Resolves once the background has saved what the turn that was stopped last had. */
  const stopped = useRef<Promise<void>>(Promise.resolve())
  /** How many turns were asked for: one read back late is not shown over a later one. */
  const asked = useRef(0)

  const {
    messages,
    status,
    error,
    sendMessage: sendChatMessage,
    regenerate,
    stop,
    resumeStream,
    clearError,
    setMessages,
  } = useChat<ChatUIMessage>({
    id: chatId,
    messages: snapshot?.messages ?? [],
    transport: portChatTransport,
    generateId: getRandomUUID,
    resume: true,
    // However the turn ended. What a step that was not kept had written is
    // still on screen, and the model never had it: what comes next goes after
    // what was kept. An answer the browser cut short is read back as failed.
    onFinish: () => {
      const turn = asked.current
      void stopped.current
        .then(async () => await sendMessage("chatLoad", { chatId }))
        .then(
          (kept) => {
            if (kept && asked.current === turn) setMessages(kept.messages)
          },
          (loadError: unknown) => {
            log.warn("Could not read the conversation back", { error: loadError })
          },
        )
    },
  })

  const busy = status === "submitted" || status === "streaming"
  const turn = lastTurnOf(messages)
  // The chat's own error is of the request made last: a turn that could not
  // be reached at all, the background having gone away. Otherwise the answer
  // says how its turn failed.
  const failure = toFailure(error) ?? (turn?.status === "failed" ? turn.error : null)
  const full = turn?.status === "failed" && turn.kind === "full"

  const send = (text: string) => {
    const parts: ChatUIMessage["parts"] = [{ type: "text", text }]
    if (attachedPage) {
      parts.push({
        type: "data-page",
        data: { title: attachedPage.title, url: attachedPage.url },
      })
    }
    if (selection) {
      parts.push({ type: "data-selection", data: { text: selection } })
      setUsedSelection(selection)
    }
    asked.current += 1
    void sendChatMessage(
      { role: "user", parts },
      { metadata: { tabId: attachedPage?.tabId ?? null } satisfies ChatRequestMetadata },
    )
  }

  const stopTurn = () => {
    stopped.current = sendMessage("chatStop", { chatId }).then(
      () => {},
      (stopError: unknown) => {
        log.warn("Could not stop the turn", { error: stopError })
      },
    )
    // Only stops reading, so that the panel is free at once: see `onFinish`.
    void stop()
  }

  const retry = () => {
    asked.current += 1
    clearError()
    void resumeStream({ metadata: { continueTurn: true } satisfies ChatRequestMetadata })
  }

  const answerAgain = () => {
    const lastUser = messages.findLastIndex((message) => message.role === "user")
    if (lastUser === -1) return
    asked.current += 1
    // Everything after the question goes, as it does in the background's copy.
    setMessages(messages.slice(0, lastUser + 1))
    void regenerate()
  }

  return (
    <>
      {messages.length === 0 && !busy ? (
        <ChatSuggestions
          hasPage={attachedPage !== null}
          hasSelection={selection !== ""}
          onPick={send}
          summary={<ChatReviewSummary shown={shown} />}
        />
      ) : (
        <ChatMessages
          messages={messages}
          status={status}
          failure={failure}
          // A conversation that is full stays full: trying again would fail the same way.
          onRetry={full ? undefined : retry}
          onNewChat={full ? onNewChat : undefined}
          onRegenerate={answerAgain}
        />
      )}
      <ChatComposer
        busy={busy}
        onSend={send}
        onStop={stopTurn}
        page={page}
        pageAttached={pageAttached}
        onPageAttachedChange={setPageAttached}
        selection={selection}
        onDismissSelection={() => setUsedSelection(pageSelection)}
      />
    </>
  )
}

/**
 * Chat in the panel: ask about the page beside it, with the model reading the
 * page and the user's notebooks through tools as it needs them.
 *
 * Like Translate, it stays mounted while another tool shows (`shown` false),
 * so coming back finds the conversation where it was.
 */
export function ChatTool({ windowId, shown }: { windowId: number | null; shown: boolean }) {
  const conversation = useCurrentConversation(windowId)
  const snapshot = useConversationSnapshot(conversation.chatId)
  const page = useActivePage(windowId)

  return (
    <div className={cn("min-h-0 flex-1 flex-col", shown ? "flex" : "hidden")}>
      <div className="mx-auto w-full max-w-[640px]">
        <SidePanelToolHeader
          title={i18n.t("sidePanel.tools.chat")}
          actions={
            <>
              <ChatHistory
                currentChatId={conversation.chatId}
                onOpen={conversation.open}
                onDeleted={conversation.startNew}
              />
              <Button
                variant="ghost-secondary"
                size="icon"
                onClick={conversation.startNew}
                title={i18n.t("sidePanel.chat.newChat")}
                aria-label={i18n.t("sidePanel.chat.newChat")}
              >
                <IconEdit className="size-4" />
              </Button>
            </>
          }
        />
      </div>
      {conversation.chatId !== null && snapshot !== undefined && (
        <ChatSession
          key={conversation.chatId}
          chatId={conversation.chatId}
          snapshot={snapshot}
          page={page}
          shown={shown}
          onNewChat={conversation.startNew}
        />
      )}
    </div>
  )
}
