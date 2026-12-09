import type { ChatStatus } from "ai"
import type { ChatErrorPayload, ChatUIMessage } from "@/utils/chat/types"
import {
  IconAlertCircle,
  IconArrowDown,
  IconCheck,
  IconCopy,
  IconRefresh,
  IconSparkles,
} from "@tabler/icons-react"
import { BuiltInAiRequestId, useCopyFeedback } from "@/components/built-in-ai-request-id"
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
import { ChatMarkdown } from "./chat-markdown"
import {
  CompactionMarker,
  PageChip,
  ReasoningTrace,
  SelectionQuote,
  ToolTrace,
} from "./message-parts"

function UserMessage({ message }: { message: ChatUIMessage }) {
  const text = getMessageText(message)
  return (
    <Message align="end">
      <MessageContent>
        {message.parts.map((part, index) =>
          part.type === "data-selection" ? (
            // oxlint-disable-next-line react/no-array-index-key -- a message's parts never reorder
            <SelectionQuote key={index} selection={part.data} />
          ) : null,
        )}
        {text && (
          <Bubble variant="muted" align="end">
            <BubbleContent className="rounded-lg text-base whitespace-pre-wrap">
              {text}
            </BubbleContent>
          </Bubble>
        )}
        {message.parts.map((part, index) =>
          // oxlint-disable-next-line react/no-array-index-key -- a message's parts never reorder
          part.type === "data-page" ? <PageChip key={index} page={part.data} /> : null,
        )}
      </MessageContent>
    </Message>
  )
}

function CopyAnswerButton({ text }: { text: string }) {
  const { copied, copy } = useCopyFeedback()
  const label = copied ? i18n.t("action.copied") : i18n.t("action.copy")
  return (
    <Button
      variant="ghost-secondary"
      size="icon-xs"
      aria-label={label}
      title={label}
      onClick={() => copy(text)}
    >
      {copied ? <IconCheck className="text-success" /> : <IconCopy />}
    </Button>
  )
}

function AssistantMessage({
  message,
  live,
  onRegenerate,
}: {
  message: ChatUIMessage
  /** Whether this answer is the one being written. */
  live: boolean
  /** Set on the last answer, once it is over. */
  onRegenerate?: () => void
}) {
  const text = getMessageText(message)
  return (
    <Message>
      <MessageContent>
        {message.parts.map((part, index) => {
          // While an answer streams, its parts only grow at the end. Read back
          // after a failure, it can have lost a marker that said nothing from
          // between two steps. Each part after it then moves down a key: it
          // mounts anew, or, where the part before it was drawn the same way,
          // takes that part's state, as one thinking trace takes whether the
          // one before it was open. Tool traces are keyed by call and keep theirs.
          // oxlint-disable react/no-array-index-key -- parts keep their places while an answer streams
          switch (part.type) {
            case "text":
              return part.text.trim() ? <ChatMarkdown key={index} text={part.text} /> : null
            case "reasoning":
              return <ReasoningTrace key={index} part={part} live={live} />
            case "dynamic-tool":
              return <ToolTrace key={part.toolCallId} part={part} live={live} />
            case "data-compaction":
              return <CompactionMarker key={index} data={part.data} />
            default:
              return null
          }
          // oxlint-enable react/no-array-index-key
        })}
        {!live && (text || onRegenerate) && (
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

function TurnFailure({ failure, onRetry }: { failure: ChatErrorPayload; onRetry: () => void }) {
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
          <Button size="sm" variant="outline" onClick={onRetry}>
            {i18n.t("sidePanel.chat.retry")}
          </Button>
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

export function ChatMessages({
  messages,
  status,
  failure,
  onRetry,
  onRegenerate,
}: {
  messages: ChatUIMessage[]
  status: ChatStatus
  failure: ChatErrorPayload | null
  onRetry: () => void
  onRegenerate: () => void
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
                      live={busy && isLast}
                      onRegenerate={isLast && !busy && !failure ? onRegenerate : undefined}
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
                <TurnFailure failure={failure} onRetry={onRetry} />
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
