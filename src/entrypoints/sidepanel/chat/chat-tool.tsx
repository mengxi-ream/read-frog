import type { ReactNode } from "react"
import type { PanelTarget } from "../host/types"
import type { ToolCallPart } from "./call-title"
import type { ApprovalAnswer } from "./tool-approval"
import type { ChatRequestMetadata } from "./transport"
import type { ActivePage } from "./use-active-page"
import type { ChatSuggestionId } from "@/utils/chat/suggestions"
import type {
  ChatActionSubject,
  ChatConversationSnapshot,
  ChatErrorPayload,
  ChatHighlight,
  ChatUIMessage,
  PageHighlight,
} from "@/utils/chat/types"
import { useChat } from "@ai-sdk/react"
import {
  IconBookmarkPlus,
  IconBulb,
  IconChecklist,
  IconEdit,
  IconFileDescription,
  IconVocabulary,
  IconWand,
} from "@tabler/icons-react"
import { getToolName } from "ai"
import { useSetAtom } from "jotai"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { toastManager } from "@/components/ui/base-ui/toast"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { authClient } from "@/utils/auth/auth-client"
import { saveChatImages } from "@/utils/chat/image-store"
import { clipHighlights } from "@/utils/chat/page-context"
import { chatPageKind, pickChatSuggestions } from "@/utils/chat/suggestions"
import { chatToolTitle } from "@/utils/chat/tool-titles"
import { lastTurnOf } from "@/utils/chat/types"
import { isBuiltInActionId } from "@/utils/constants/custom-action"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { openOptionsPage } from "@/utils/navigation"
import { cn } from "@/utils/styles/utils"
import { SidePanelToolHeader } from "../components/tool-header"
import { usePanelHost } from "../host/context"
import { useActivePage, useCurrentConversation } from "../host/hooks"
import { ChatComposer } from "./chat-composer"
import { ChatHistory } from "./chat-history"
import { ImageDropOverlay } from "./chat-images"
import { ChatMessages } from "./chat-messages"
import { ChatReviewSummary } from "./review-summary"
import { ChatTurnError, portChatTransport } from "./transport"
import { usePageState } from "./use-active-page"
import {
  imageFilesOf,
  imagesSendable,
  useChatImageInput,
  useComposerImages,
} from "./use-composer-images"
import { useConversationSnapshot } from "./use-conversation"

const log = createLogger("sidepanel/chat")

const NO_HIGHLIGHTS: PageHighlight[] = []

/** A highlight as a message keeps it: without the id it had on the page. */
function toChatHighlight({ text, shown, sentence }: PageHighlight): ChatHighlight {
  return { text, ...(shown && { shown }), sentence }
}

function toFailure(error: Error | undefined): ChatErrorPayload | null {
  if (!error) return null
  return error instanceof ChatTurnError ? error.payload : { message: error.message }
}

/** Each suggestion's icon: what it does to the words, the text or the page. */
const SUGGESTION_ICONS: Record<ChatSuggestionId, ReactNode> = {
  defineTerm: <IconVocabulary />,
  saveTerm: <IconBookmarkPlus />,
  explainSelection: <IconBulb />,
  simplifySelection: <IconWand />,
  saveHighlights: <IconBookmarkPlus />,
  explainHighlights: <IconBulb />,
  quizHighlights: <IconChecklist />,
  summarizeVideo: <IconFileDescription />,
  videoWords: <IconVocabulary />,
  quizVideo: <IconChecklist />,
  summarizePage: <IconFileDescription />,
  pageWords: <IconVocabulary />,
  quizPage: <IconChecklist />,
  quizSavedWords: <IconChecklist />,
}

/**
 * A new conversation: what is due first, under the header; then, just above
 * the composer where the eye already is, what Chat is, or what it asks of the
 * AI action it was opened for, and what to say first, sent as written (in the
 * language the panel is in). The suggestions are rows, their icons on the
 * text's edge; a long one wraps, none is cut.
 */
function ChatSuggestions({
  title,
  description,
  suggestions,
  onPick,
  summary,
}: {
  title: string
  description: ReactNode
  suggestions: { id: string; icon: ReactNode; text: string }[]
  onPick: (text: string) => void
  /** Chat's review summary, above the rest. */
  summary?: ReactNode
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[640px] flex-1 flex-col gap-6 px-4 pt-2 pb-4">
        {summary}
        <div className="mt-auto flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg leading-snug font-semibold">{title}</h2>
            <p className="text-sm leading-normal text-pretty text-muted-foreground">
              {description}
            </p>
          </div>
          {/* Rows 8px out, so their icons start on the text's edge. */}
          <ul className="-mx-2 flex flex-col">
            {suggestions.map((suggestion) => (
              <li key={suggestion.id}>
                <Button
                  variant="ghost"
                  className="h-auto min-h-9 w-full items-start justify-start gap-2 px-[7px] py-[7px] text-left text-base leading-normal font-normal whitespace-normal touch:py-[11px] [&_svg]:mt-[3px] [&_svg]:text-muted-foreground"
                  onClick={() => onPick(suggestion.text)}
                >
                  {suggestion.icon}
                  <span className="min-w-0">{suggestion.text}</span>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

/**
 * A conversation opened from the options page for an AI action: Read Frog asks
 * what the action should do, with nothing sent and nothing spent yet.
 */
function ActionStart({
  action,
  onPick,
}: {
  action: ChatActionSubject
  onPick: (text: string) => void
}) {
  const isNew = action.kind === "new"
  return (
    <ChatSuggestions
      title={
        isNew
          ? i18n.t("sidePanel.chat.actionStart.newTitle")
          : i18n.t("sidePanel.chat.actionStart.changeTitle", [action.name])
      }
      description={
        <>
          {i18n.t("sidePanel.chat.actionStart.description")}
          {!isNew && isBuiltInActionId(action.actionId) && (
            <span className="block">{i18n.t("sidePanel.chat.actionStart.copyNote")}</span>
          )}
        </>
      }
      suggestions={(isNew
        ? (["formal", "grammar", "natural"] as const)
        : (["shorter", "simpler", "example"] as const)
      ).map((id) => ({
        id,
        icon: <IconWand />,
        text: i18n.t(`sidePanel.chat.actionStart.suggestions.${id}`),
      }))}
      onPick={onPick}
    />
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
  const host = usePanelHost()
  const {
    readable,
    selection: pageSelection,
    highlights: pageHighlights,
  } = usePageState(page, host.readPageState)
  const { data: session } = authClient.useSession()
  // A selection goes with one message: once sent or taken off, it stays off
  // until the user selects something else.
  const [usedSelection, setUsedSelection] = useState("")
  const selection = pageSelection === usedSelection ? "" : pageSelection
  // So do the page's highlights, until one is added or removed. One the
  // user takes off the list stays off until a message is sent.
  const highlightsKey = pageHighlights.map((highlight) => highlight.id).join(" ")
  const [usedHighlights, setUsedHighlights] = useState("")
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(() => new Set())
  const highlights =
    highlightsKey === usedHighlights
      ? NO_HIGHLIGHTS
      : pageHighlights.filter((highlight) => !leftOut.has(highlight.id))

  const attachedPage = pageAttached ? page : null
  const setChatConfig = useSetAtom(configFieldsAtomMap.chat)

  const images = useComposerImages()
  const imageInput = useChatImageInput()
  /** The user tried to attach images to a model that reads none: the composer says so. */
  const [imagesRefused, setImagesRefused] = useState(false)
  const attachImages = (files: File[]) => {
    if (files.length === 0) return
    if (imageInput.allowance === null) {
      setImagesRefused(true)
      return
    }
    setImagesRefused(false)
    images.add(files)
  }
  /** How deep files are dragged into the conversation: the drop overlay shows while above 0. */
  const [dragDepth, setDragDepth] = useState(0)

  /** Resolves once the background has saved what the turn that was stopped last had. */
  const stopped = useRef<Promise<void>>(Promise.resolve())
  /** How many turns were asked for: one read back late is not shown over a later one. */
  const asked = useRef(0)
  /**
   * Whether a message waits for its images to be kept. The conversation still
   * looks empty meanwhile, and a suggestion clicked again would go first.
   */
  const sending = useRef(false)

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
            // One without a message was never saved: what failed is still on screen, to try again.
            if (kept?.messages.length && asked.current === turn) setMessages(kept.messages)
          },
          (loadError: unknown) => {
            log.warn("Could not read the conversation back", { error: loadError })
          },
        )
    },
  })

  const busy = status === "submitted" || status === "streaming"
  const isEmpty = messages.length === 0 && !busy
  const turn = lastTurnOf(messages)
  /**
   * The AI action the conversation was opened for. A message takes it along
   * until there is an answer: the one before may not have been saved.
   */
  const subject = messages.some(({ role }) => role === "assistant") ? undefined : snapshot?.action
  // The chat's own error is of the request made last: a turn that could not
  // be reached at all, the background having gone away. Otherwise the answer
  // says how its turn failed.
  const failure = toFailure(error) ?? (turn?.status === "failed" ? turn.error : null)
  const full = turn?.status === "failed" && turn.kind === "full"

  const send = async (text: string) => {
    if (sending.current || !imagesSendable(images, imageInput)) return
    const ready = images.ready
    if (!text && ready.length === 0) return
    const parts: ChatUIMessage["parts"] = ready.map(({ id, image }) => ({
      type: "data-image",
      data: {
        id,
        mediaType: image.mediaType,
        width: image.width,
        height: image.height,
        bytes: image.data.length,
      },
    }))
    if (subject) parts.push({ type: "data-action", data: subject })
    if (text) parts.push({ type: "text", text })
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
    if (highlights.length > 0) {
      parts.push({
        type: "data-highlights",
        data: clipHighlights(highlights.map(toChatHighlight)),
      })
      setUsedHighlights(highlightsKey)
      setLeftOut(new Set())
    }
    images.clear()
    setImagesRefused(false)
    asked.current += 1
    // The images are kept before the message names them: the background
    // reads them for the turn the message starts.
    if (ready.length > 0) {
      sending.current = true
      try {
        await saveChatImages(
          chatId,
          ready.map(({ id, image }) => ({ id, mediaType: image.mediaType, data: image.data })),
        )
      } catch (saveError) {
        log.warn("Could not keep the message's images", { error: saveError })
      }
      sending.current = false
    }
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

  const retry = (dropImages = false) => {
    asked.current += 1
    clearError()
    void resumeStream({
      metadata: { continueTurn: true, dropImages } satisfies ChatRequestMetadata,
    })
  }

  /**
   * Goes on with the turn that waits, as the user answered its calls. "Always"
   * lets their tools run from now on, which is saved before the turn goes on:
   * the background reads it when the turn starts.
   */
  const answerCalls = async (calls: ToolCallPart[], answer: ApprovalAnswer) => {
    if (answer === "always") {
      const tools = new Map(calls.map((call) => [getToolName(call), call.title]))
      try {
        await setChatConfig((chat) => ({
          toolPermissions: {
            ...chat.toolPermissions,
            ...Object.fromEntries([...tools.keys()].map((name) => [name, "allow" as const])),
          },
        }))
        toastManager.add({
          title: i18n.t("sidePanel.chat.approval.alwaysAllowed", [
            [...tools].map(([name, title]) => chatToolTitle(name, title)).join(", "),
          ]),
          actionProps: {
            children: i18n.t("sidePanel.chat.approval.changeSetting"),
            onClick: () => void openOptionsPage({ route: "/chat" }),
          },
        })
      } catch (writeError) {
        // The calls are still allowed: only the next ones ask again.
        log.warn("Could not save the tools to run without asking", { error: writeError })
      }
    }
    asked.current += 1
    void resumeStream({
      metadata: {
        decisions: calls.map((call) => ({
          approvalId: call.approval!.id,
          approved: answer !== "deny",
        })),
      } satisfies ChatRequestMetadata,
    })
  }

  const answerAgain = () => {
    const lastUser = messages.findLastIndex((message) => message.role === "user")
    if (lastUser === -1) return
    asked.current += 1
    // Everything after the question goes, as it does in the background's copy.
    setMessages(messages.slice(0, lastUser + 1))
    void regenerate()
  }

  /** Files, not text or a link, are dragged: only those are taken. */
  const dragsFiles = (event: React.DragEvent) => event.dataTransfer.types.includes("Files")

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={(event) => {
        if (!dragsFiles(event)) return
        event.preventDefault()
        setDragDepth((depth) => depth + 1)
      }}
      onDragOver={(event) => {
        if (!dragsFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = imageInput.allowance === null ? "none" : "copy"
      }}
      onDragLeave={(event) => {
        if (!dragsFiles(event)) return
        setDragDepth((depth) => Math.max(0, depth - 1))
      }}
      onDrop={(event) => {
        if (!dragsFiles(event)) return
        event.preventDefault()
        setDragDepth(0)
        attachImages(imageFilesOf(event.dataTransfer.files))
      }}
    >
      {isEmpty && subject ? (
        <ActionStart action={subject} onPick={(text) => void send(text)} />
      ) : isEmpty ? (
        <ChatSuggestions
          title={i18n.t("sidePanel.chat.empty.title")}
          description={i18n.t("sidePanel.chatDescription")}
          suggestions={pickChatSuggestions({
            // A page the browser keeps Chat out of has nothing to ask about.
            page: attachedPage && readable ? chatPageKind(attachedPage.url) : null,
            selection,
            highlightedWords: highlights.filter(({ sentence }) => sentence !== "").length,
            signedIn: Boolean(session?.user),
          }).map(({ id, text }) => ({ id, icon: SUGGESTION_ICONS[id], text }))}
          onPick={(text) => void send(text)}
          summary={<ChatReviewSummary shown={shown} />}
        />
      ) : (
        <ChatMessages
          messages={messages}
          status={status}
          failure={failure}
          // A conversation that is full stays full: trying again would fail the same way.
          onRetry={full ? undefined : () => retry()}
          onRetryWithoutImages={full ? undefined : () => retry(true)}
          onNewChat={full ? onNewChat : undefined}
          onRegenerate={answerAgain}
          onAnswer={(calls, answer) => void answerCalls(calls, answer)}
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
        highlights={highlights}
        onDismissHighlights={() => setUsedHighlights(highlightsKey)}
        onLeaveOutHighlight={(id) => setLeftOut((current) => new Set(current).add(id))}
        images={images}
        imageInput={imageInput}
        onImages={attachImages}
        imagesRefused={imagesRefused}
        onDismissImagesRefused={() => setImagesRefused(false)}
      />
      {dragDepth > 0 && (
        <ImageDropOverlay
          readsImages={imageInput.allowance !== null}
          settingsProviderId={imageInput.settingsProviderId}
        />
      )}
    </div>
  )
}

/**
 * Chat in the panel: ask about the page beside it, with the model reading the
 * page and the user's notebooks through tools as it needs them.
 *
 * Like Translate, it stays mounted while another tool shows (`shown` false),
 * so coming back finds the conversation where it was.
 */
export function ChatTool({ target, shown }: { target: PanelTarget | null; shown: boolean }) {
  const conversation = useCurrentConversation(target)
  const snapshot = useConversationSnapshot(conversation.chatId)
  const page = useActivePage(target)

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
