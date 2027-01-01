import type { ChatStatus } from "ai"
import type { ReactNode } from "react"
import type { Direction } from "./answer-direction"
import type { AnswerSegment } from "./answer-steps"
import type { ToolCallPart } from "./call-title"
import type { ApprovalAnswer } from "./tool-approval"
import type { ChatActionVersion } from "@/utils/chat/action-version"
import type { ChatErrorPayload, ChatUIMessage } from "@/utils/chat/types"
import { IconAlertCircle, IconArrowDown, IconRefresh } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { Fragment } from "react"
import { BuiltInAiRequestId } from "@/components/built-in-ai-request-id"
import { Alert, AlertDescription } from "@/components/ui/base-ui/alert"
import { Bubble, BubbleContent } from "@/components/ui/base-ui/bubble"
import { Button } from "@/components/ui/base-ui/button"
import { Message, MessageContent, MessageFooter } from "@/components/ui/base-ui/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/base-ui/message-scroller"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { actionVersionState } from "@/utils/chat/action-version"
import { cardAnswerText } from "@/utils/chat/card"
import { getMessageText } from "@/utils/chat/page-context"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { PANEL_TEXT_ATTRIBUTE } from "../selection/panel-text"
import { ActionVersionCard } from "./action-version-card"
import { readerDirection } from "./answer-direction"
import { actionVersionsOf, answerSegments, stoppedByUser } from "./answer-steps"
import { CardAnswer, CardRunBubble } from "./card-message"
import { MessageImages } from "./chat-images"
import { ChatMarkdown } from "./chat-markdown"
import { CopyAnswerButton } from "./copy-answer-button"
import {
  CompactionMarker,
  MessageContext,
  StepGroup,
  StoppedNote,
  ThinkingLine,
} from "./message-parts"
import { ToolApprovalCard } from "./tool-approval"

/**
 * Each item clips what it paints to its own box (content-visibility: auto), so
 * a focus ring at its edge is cut off unless the item has room for it: 10px of
 * the 16px gutter is inside the items, for the answer footer pulled out to the
 * text's edge, and 6px of the 24px between them, for a step line's ring above
 * the answer's first word. The list's own padding is less by as much.
 */
const ITEM_CLASS_NAME = "px-2.5 py-1.5"

/**
 * What a message says, as a card opened on a selection in it takes it (`PANEL_TEXT_ATTRIBUTE`): its
 * words and a card's answer, without what is drawn around them (the page it went with, the steps,
 * the buttons, the model's name).
 */
function panelText(message: ChatUIMessage): string {
  return message.parts
    .flatMap((part) =>
      part.type === "text"
        ? [part.text]
        : part.type === "data-card"
          ? [cardAnswerText(part.data)]
          : [],
    )
    .join("\n")
    .trim()
}

/** Your message: what went with it, above it on the right, then your words in a bubble. */
function UserMessage({ message }: { message: ChatUIMessage }) {
  const text = getMessageText(message)
  const images = message.parts.flatMap((part) => (part.type === "data-image" ? [part.data] : []))
  const find = <Type extends ChatUIMessage["parts"][number]["type"]>(type: Type) =>
    message.parts.find(
      (part): part is Extract<ChatUIMessage["parts"][number], { type: Type }> => part.type === type,
    )
  const cardRun = find("data-cardRun")
  return (
    <Message align="end" {...{ [PANEL_TEXT_ATTRIBUTE]: panelText(message) }}>
      <MessageContent className="gap-1.5">
        <MessageContext
          action={find("data-action")?.data}
          page={find("data-page")?.data}
          highlights={find("data-highlights")?.data}
          selection={find("data-selection")?.data}
        />
        <MessageImages images={images} />
        {text && (
          <Bubble variant="muted" align="end" className="max-w-[85%]">
            <BubbleContent
              dir="auto"
              className="rounded-lg px-3 py-2 text-base leading-relaxed whitespace-pre-wrap"
            >
              {text}
            </BubbleContent>
          </Bubble>
        )}
        {cardRun && <CardRunBubble run={cardRun.data} />}
      </MessageContent>
    </Message>
  )
}

function AssistantMessage({
  message,
  reader,
  live,
  versionsInChat,
  savedVersions,
  onRegenerate,
  onAnswer,
}: {
  message: ChatUIMessage
  /** Which way the user reads. */
  reader: Direction
  /** Whether this answer is the one being written. */
  live: boolean
  /** The versions of AI actions the whole conversation has, in order. */
  versionsInChat: readonly ChatActionVersion[]
  /** The ids of those the settings have now. */
  savedVersions: ReadonlySet<string>
  /** Set on the last answer, once it is over, unless it failed or has a version that is saved. */
  onRegenerate?: () => void
  /** Set on the last answer while its calls wait for the user and nothing runs. */
  onAnswer?: (calls: ToolCallPart[], answer: ApprovalAnswer) => void
}) {
  const text = getMessageText(message)
  const segments = answerSegments(message, live, savedVersions)
  const waiting = segments.some((segment) => segment.kind === "approval")

  const view = (segment: AnswerSegment): ReactNode => {
    switch (segment.kind) {
      case "steps":
        return <StepGroup rows={segment.rows} live={segment.live} />
      case "text":
        return (
          <ChatMarkdown
            text={segment.part.text}
            reader={reader}
            writing={live && segment.part.state === "streaming"}
          />
        )
      case "approval":
        return (
          <ToolApprovalCard
            calls={segment.calls}
            onAnswer={onAnswer && ((answer) => onAnswer(segment.calls, answer))}
          />
        )
      case "card":
        return <CardAnswer card={segment.part.data} />
      case "version":
        return (
          <ActionVersionCard
            version={segment.version}
            versionsInChat={versionsInChat}
            onTryAgain={onRegenerate}
          />
        )
      case "compaction":
        return <CompactionMarker data={segment.part.data} />
      default:
        return null
    }
  }

  return (
    <Message {...{ [PANEL_TEXT_ATTRIBUTE]: panelText(message) }}>
      <MessageContent className="gap-3">
        {segments.map((segment) => (
          <Fragment key={segment.key}>{view(segment)}</Fragment>
        ))}
        {stoppedByUser(message) && <StoppedNote />}
        {!live && !waiting && (text || onRegenerate) && (
          // Pulled left, so the first icon starts on the text's edge.
          <MessageFooter className="-ml-1.5 gap-0.5 px-0">
            {text && <CopyAnswerButton text={text} />}
            {onRegenerate && (
              <Button
                variant="ghost-secondary"
                size="icon-sm"
                aria-label={i18n.t("action.regenerate")}
                title={i18n.t("action.regenerate")}
                onClick={onRegenerate}
              >
                <IconRefresh />
              </Button>
            )}
            {message.metadata?.model && (
              <span className="ml-1 truncate text-sm leading-normal font-normal">
                {message.metadata.model}
              </span>
            )}
          </MessageFooter>
        )}
      </MessageContent>
    </Message>
  )
}

/**
 * How a turn that did not end well says so: red border and icon, the words in
 * the text's colour, a filled button for the way on and outlined ones for the
 * rest. 12px inside and 8px after the icon, so the words start where a card's do.
 */
function TurnFailure({
  failure,
  onRetry,
  onRetryWithoutImages,
  onNewChat,
}: {
  failure: ChatErrorPayload
  /** Missing where trying again would only fail the same way. */
  onRetry?: () => void
  /** Offered when the model could not take the images it was sent. */
  onRetryWithoutImages?: () => void
  onNewChat?: () => void
}) {
  const { action, builtInAiRequestId } = failure
  return (
    <Alert variant="destructive" className="px-3 py-2.5 has-[>svg]:gap-x-2">
      <IconAlertCircle className="size-4" />
      {/* Lines as long as they come: balanced, two lines leave half the box empty. */}
      <AlertDescription className="col-start-2 text-pretty">
        <div className="leading-normal">{failure.message}</div>
        {builtInAiRequestId && (
          <BuiltInAiRequestId requestId={builtInAiRequestId} className="mt-1.5" />
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          {action && (
            <Button
              size="sm"
              onClick={() => void sendMessage("openPage", { url: action.url, active: true })}
            >
              {action.label}
            </Button>
          )}
          {failure.imagesRefused && onRetryWithoutImages && (
            <Button size="sm" onClick={onRetryWithoutImages}>
              {i18n.t("sidePanel.chat.images.retryWithout")}
            </Button>
          )}
          {onRetry && (
            <Button size="sm" variant="outline" onClick={onRetry}>
              {i18n.t("sidePanel.chat.retry")}
            </Button>
          )}
          {onNewChat && (
            <Button size="sm" variant="outline" onClick={onNewChat}>
              {i18n.t("sidePanel.chat.newChat")}
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  )
}

/** Whether an answer has something to show yet. */
function hasVisibleParts(message: ChatUIMessage | undefined): boolean {
  return (
    message?.role === "assistant" &&
    message.parts.some((part) => part.type !== "step-start" && part.type !== "data-compaction")
  )
}

/**
 * Whether an answer that is over shows nothing at all: a turn that failed
 * before it had written a thing leaves one, to say how it ended.
 */
function isBlank(message: ChatUIMessage): boolean {
  return (
    message.role === "assistant" &&
    !message.parts.some((part) =>
      part.type === "data-compaction"
        ? // As `CompactionMarker` draws them once the answer is over.
          part.data.kind === "trimmed" ||
          part.data.kind === "summary" ||
          part.data.kind === "images"
        : part.type !== "step-start",
    )
  )
}

/** What the user said last before a message. */
function questionBefore(messages: readonly ChatUIMessage[], index: number): string {
  const question = messages.slice(0, index).findLast(({ role }) => role === "user")
  return question ? getMessageText(question) : ""
}

export function ChatMessages({
  messages,
  status,
  failure,
  onRetry,
  onRetryWithoutImages,
  onNewChat,
  onRegenerate,
  onAnswer,
}: {
  messages: ChatUIMessage[]
  status: ChatStatus
  failure: ChatErrorPayload | null
  onRetry?: () => void
  onRetryWithoutImages?: () => void
  onNewChat?: () => void
  onRegenerate: () => void
  onAnswer: (calls: ToolCallPart[], answer: ApprovalAnswer) => void
}) {
  const busy = status === "submitted" || status === "streaming"
  const last = messages.at(-1)
  // Between the user's message and the answer's first word.
  const waiting = busy && !hasVisibleParts(last)
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const { targetCode } = useAtomValue(configFieldsAtomMap.language)
  const versionsInChat = messages.flatMap(actionVersionsOf)
  // By action: of two versions that are the same, the last is the one that is saved.
  const savedByAction = new Map(
    versionsInChat
      .filter(
        (version) => actionVersionState(selectionToolbar, version, versionsInChat) === "saved",
      )
      .map((version) => [version.action.id, version.id]),
  )
  const savedVersions = new Set(savedByAction.values())
  // Written again, the answer would be gone, and with it what its Undo puts back.
  const lastIsSaved =
    last !== undefined && actionVersionsOf(last).some(({ id }) => savedVersions.has(id))

  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller className="min-h-0 flex-1">
        <MessageScrollerViewport>
          <MessageScrollerContent className="mx-auto w-full max-w-[640px] gap-3 px-1.5 pt-0.5 pb-4.5">
            {messages.map((message, index) => {
              const isLast = index === messages.length - 1
              const live = busy && isLast
              if (!live && isBlank(message)) return null
              return (
                <MessageScrollerItem
                  key={message.id}
                  messageId={message.id}
                  scrollAnchor={message.role === "user"}
                  className={ITEM_CLASS_NAME}
                >
                  {message.role === "user" ? (
                    <UserMessage message={message} />
                  ) : (
                    <AssistantMessage
                      message={message}
                      reader={readerDirection(targetCode, questionBefore(messages, index))}
                      live={live}
                      versionsInChat={versionsInChat}
                      savedVersions={savedVersions}
                      onRegenerate={
                        isLast && !busy && !failure && !lastIsSaved ? onRegenerate : undefined
                      }
                      onAnswer={isLast && !busy ? onAnswer : undefined}
                    />
                  )}
                </MessageScrollerItem>
              )
            })}
            {waiting && (
              <MessageScrollerItem className={ITEM_CLASS_NAME}>
                <ThinkingLine />
              </MessageScrollerItem>
            )}
            {failure && !busy && (
              <MessageScrollerItem className={ITEM_CLASS_NAME}>
                <TurnFailure
                  failure={failure}
                  onRetry={onRetry}
                  onRetryWithoutImages={onRetryWithoutImages}
                  onNewChat={onNewChat}
                />
              </MessageScrollerItem>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton
          aria-label={i18n.t("sidePanel.chat.scrollToEnd")}
          title={i18n.t("sidePanel.chat.scrollToEnd")}
        >
          <IconArrowDown />
        </MessageScrollerButton>
      </MessageScroller>
    </MessageScrollerProvider>
  )
}
