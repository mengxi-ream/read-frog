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
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"
import { SidePanelToolHeader } from "../components/tool-header"
import { ChatComposer } from "./chat-composer"
import { ChatHistory } from "./chat-history"
import { ChatMessages } from "./chat-messages"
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
}: {
  hasPage: boolean
  hasSelection: boolean
  onPick: (text: string) => void
}) {
  const suggestions = [
    hasSelection && i18n.t("sidePanel.chat.suggestions.explainSelection"),
    hasPage && i18n.t("sidePanel.chat.suggestions.summarize"),
    hasPage && i18n.t("sidePanel.chat.suggestions.keyWords"),
    i18n.t("sidePanel.chat.suggestions.reviewNotes"),
  ].filter((suggestion): suggestion is string => typeof suggestion === "string")

  return (
    <Empty className="px-4">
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
 * to one still running when the panel comes back (`resume`).
 */
function ChatSession({
  chatId,
  snapshot,
  page,
}: {
  chatId: string
  snapshot: ChatConversationSnapshot | null
  page: ActivePage | null
}) {
  const [pageAttached, setPageAttached] = useState(true)
  const pageSelection = usePageSelection(page)
  // A selection goes with one message: once sent or taken off, it stays off
  // until the user selects something else.
  const [usedSelection, setUsedSelection] = useState("")
  const selection = pageSelection === usedSelection ? "" : pageSelection

  const attachedPage = pageAttached ? page : null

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
  })

  // The last turn's failure as the background kept it, for a panel that was
  // not there to see it; until the next thing the user does.
  const [keptFailure, setKeptFailure] = useState(snapshot?.lastError ?? null)
  const failure = toFailure(error) ?? keptFailure
  const busy = status === "submitted" || status === "streaming"

  /**
   * Shows the conversation as the background has it. What a failed step had
   * written is still on screen, and the background dropped it: the model never
   * had it, and what comes next goes after what was kept.
   */
  const showKept = async () => {
    const kept = await sendMessage("chatLoad", { chatId }).catch(() => null)
    if (kept) setMessages(kept.messages)
  }

  const send = async (text: string) => {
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
    if (failure) await showKept()
    setKeptFailure(null)
    void sendChatMessage(
      { role: "user", parts },
      { metadata: { tabId: attachedPage?.tabId ?? null } satisfies ChatRequestMetadata },
    )
  }

  const stopTurn = () => {
    void sendMessage("chatStop", { chatId }).catch((stopError: unknown) => {
      log.warn("Could not stop the turn", { error: stopError })
    })
    void stop()
  }

  // The button stays until the conversation is read back and the turn shows
  // as running. A second click in that time would ask for the turn again, and
  // the background stops the first for it. Where the failed turn had ended on
  // tool results, that stop ends the answer, and the second has nothing left
  // to go on with.
  const retrying = useRef(false)
  const retry = async () => {
    if (retrying.current) return
    retrying.current = true
    try {
      await showKept()
      setKeptFailure(null)
      clearError()
      await resumeStream({ metadata: { continueTurn: true } satisfies ChatRequestMetadata })
    } finally {
      retrying.current = false
    }
  }

  const answerAgain = () => {
    const lastUser = messages.findLastIndex((message) => message.role === "user")
    if (lastUser === -1) return
    setKeptFailure(null)
    // Everything after the question goes, as it does in the background's copy.
    // The lines that tell of a summary or a cut come back with the new answer.
    setMessages(messages.slice(0, lastUser + 1))
    void regenerate()
  }

  return (
    <>
      {messages.length === 0 && !busy ? (
        <ChatSuggestions
          hasPage={attachedPage !== null}
          hasSelection={selection !== ""}
          onPick={(text) => void send(text)}
        />
      ) : (
        <ChatMessages
          messages={messages}
          status={status}
          failure={failure}
          onRetry={() => void retry()}
          onRegenerate={answerAgain}
        />
      )}
      <ChatComposer
        busy={busy}
        onSend={(text) => void send(text)}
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
        />
      )}
    </div>
  )
}
