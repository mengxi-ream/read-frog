import type { ChatStatus } from "ai"
import type { ReactNode } from "react"
import type { ToolCallPart } from "./call-title"
import type { ApprovalAnswer } from "./tool-approval"
import type { ChatErrorPayload, ChatUIMessage } from "@/utils/chat/types"
import { IconAlertCircle, IconArrowDown, IconRefresh, IconSparkles } from "@tabler/icons-react"
import { isToolUIPart } from "ai"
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
import { Trace, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/base-ui/trace"
import { getMessageText } from "@/utils/chat/page-context"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { CardAnswer, CardRunBubble } from "./card-message"
import { MessageImages } from "./chat-images"
import { ChatMarkdown } from "./chat-markdown"
import { CopyAnswerButton } from "./copy-answer-button"
import {
  CompactionMarker,
  HighlightsCard,
  PageChip,
  ReasoningTrace,
  SelectionQuote,
  ToolTrace,
} from "./message-parts"
import { ToolApprovalCard } from "./tool-approval"

/** The calls of the answer that wait for the user. */
function waitingCalls(message: ChatUIMessage): ToolCallPart[] {
  return message.parts.filter(
    (part): part is ToolCallPart => isToolUIPart(part) && part.state === "approval-requested",
  )
}

function UserMessage({ message }: { message: ChatUIMessage }) {
  const text = getMessageText(message)
  const images = message.parts.flatMap((part) => (part.type === "data-image" ? [part.data] : []))
  return (
    <Message align="end">
      <MessageContent>
        {message.parts.map((part, index) =>
          part.type === "data-selection" ? (
            // oxlint-disable-next-line react/no-array-index-key -- a message's parts never reorder
            <SelectionQuote key={index} selection={part.data} />
          ) : null,
        )}
        {message.parts.map((part, index) =>
          part.type === "data-highlights" ? (
            // oxlint-disable-next-line react/no-array-index-key -- a message's parts never reorder
            <HighlightsCard key={index} highlights={part.data} />
          ) : null,
        )}
        <MessageImages images={images} />
        {text && (
          <Bubble variant="muted" align="end">
            <BubbleContent className="rounded-lg text-base whitespace-pre-wrap">
              {text}
            </BubbleContent>
          </Bubble>
        )}
        {message.parts.map((part, index) =>
          // oxlint-disable-next-line react/no-array-index-key -- a message's parts never reorder
          part.type === "data-cardRun" ? <CardRunBubble key={index} run={part.data} /> : null,
        )}
        {message.parts.map((part, index) =>
          // oxlint-disable-next-line react/no-array-index-key -- a message's parts never reorder
          part.type === "data-page" ? <PageChip key={index} page={part.data} /> : null,
        )}
      </MessageContent>
    </Message>
  )
}

type AnswerPart = ChatUIMessage["parts"][number]

/** What an answer's part is drawn with: whether the answer is being written, and the part's place in it. */
interface AnswerPartProps<Part> {
  part: Part
  live: boolean
  message: ChatUIMessage
}

/**
 * How each kind of part of an answer is drawn, a tool call apart: its kind is
 * named after its tool. A kind without a row is not drawn: a step's start,
 * and whatever a later version keeps that this one does not know.
 */
const ANSWER_PART_VIEWS: {
  [Type in AnswerPart["type"]]?: (
    props: AnswerPartProps<Extract<AnswerPart, { type: Type }>>,
  ) => ReactNode
} = {
  text: ({ part }) => (part.text.trim() ? <ChatMarkdown text={part.text} /> : null),
  reasoning: ({ part, live }) => <ReasoningTrace part={part} live={live} />,
  "data-card": ({ part }) => <CardAnswer card={part.data} />,
  "data-compaction": ({ part, message }) =>
    // Every cut is told of in the same words, so an answer says it once.
    part.data.kind === "trimmed" && part !== firstCutOf(message) ? null : (
      <CompactionMarker data={part.data} />
    ),
}

function firstCutOf(message: ChatUIMessage): AnswerPart | undefined {
  return message.parts.find(
    (part) => part.type === "data-compaction" && part.data.kind === "trimmed",
  )
}

function AssistantMessage({
  message,
  live,
  onRegenerate,
  onAnswer,
}: {
  message: ChatUIMessage
  /** Whether this answer is the one being written. */
  live: boolean
  /** Set on the last answer, once it is over. */
  onRegenerate?: () => void
  /** Set on the last answer while its calls wait for the user and nothing runs. */
  onAnswer?: (calls: ToolCallPart[], answer: ApprovalAnswer) => void
}) {
  const text = getMessageText(message)
  // The calls of a step that wait for the user are answered on one card,
  // drawn where the first of them is.
  const waiting = waitingCalls(message)
  return (
    <Message>
      <MessageContent>
        {message.parts.map((part, index) => {
          if (isToolUIPart(part)) {
            if (part.state !== "approval-requested") {
              return <ToolTrace key={part.toolCallId} part={part} live={live} />
            }
            if (part !== waiting[0]) return null
            return (
              <ToolApprovalCard
                key={part.toolCallId}
                calls={waiting}
                onAnswer={onAnswer && ((answer) => onAnswer(waiting, answer))}
              />
            )
          }
          const view = ANSWER_PART_VIEWS[part.type] as
            | ((props: AnswerPartProps<AnswerPart>) => ReactNode)
            | undefined
          // oxlint-disable-next-line react/no-array-index-key -- an answer's parts only grow at the end
          return view ? <Fragment key={index}>{view({ part, live, message })}</Fragment> : null
        })}
        {!live && waiting.length === 0 && (text || onRegenerate) && (
          <MessageFooter className="-ml-1 gap-0.5 px-0">
            {text && <CopyAnswerButton text={text} />}
            {onRegenerate && (
              <Button
                variant="ghost-secondary"
                size="icon-xs"
                aria-label={i18n.t("action.regenerate")}
                title={i18n.t("action.regenerate")}
                onClick={onRegenerate}
              >
                <IconRefresh />
              </Button>
            )}
            {message.metadata?.model && (
              <span className="ml-1 truncate font-normal">{message.metadata.model}</span>
            )}
          </MessageFooter>
        )}
      </MessageContent>
    </Message>
  )
}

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
    <Alert variant="destructive">
      <IconAlertCircle className="size-4" />
      <AlertDescription className="col-start-2">
        {failure.message}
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

  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller className="min-h-0 flex-1">
        <MessageScrollerViewport>
          <MessageScrollerContent className="mx-auto w-full max-w-[640px] gap-5 px-4 pt-1 pb-4">
            {messages.map((message, index) => {
              const isLast = index === messages.length - 1
              const live = busy && isLast
              if (!live && isBlank(message)) return null
              return (
                <MessageScrollerItem
                  key={message.id}
                  messageId={message.id}
                  scrollAnchor={message.role === "user"}
                >
                  {message.role === "user" ? (
                    <UserMessage message={message} />
                  ) : (
                    <AssistantMessage
                      message={message}
                      live={live}
                      onRegenerate={isLast && !busy && !failure ? onRegenerate : undefined}
                      onAnswer={isLast && !busy ? onAnswer : undefined}
                    />
                  )}
                </MessageScrollerItem>
              )
            })}
            {waiting && (
              <MessageScrollerItem>
                <Trace>
                  <TraceLine status="running">
                    <TraceIcon>
                      <IconSparkles />
                    </TraceIcon>
                    <TraceTitle>{i18n.t("thinking.label")}</TraceTitle>
                  </TraceLine>
                </Trace>
              </MessageScrollerItem>
            )}
            {failure && !busy && (
              <MessageScrollerItem>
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
