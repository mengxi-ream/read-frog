import type { ToolCallPart } from "./call-title"
import type { ChatCallPreview } from "@/utils/chat/types"
import { IconAlertTriangle, IconShieldQuestion } from "@tabler/icons-react"
import { getToolName } from "ai"
import { useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/base-ui/card"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { callTitle } from "./call-title"

/** How the user answered a card: every call on it the same way. */
export type ApprovalAnswer = "once" | "always" | "deny"

function previewOf(part: ToolCallPart): ChatCallPreview {
  return part.approval?.descriptor ?? {}
}

function countedMore(count: number): string {
  return i18n.t(
    count === 1 ? "sidePanel.chat.approval.moreOne" : "sidePanel.chat.approval.moreOther",
    [count],
  )
}

/** What a call would do, line by line: the notes it touches, how it changes them, its arguments. */
function CallRows({ preview }: { preview: ChatCallPreview }) {
  const more = preview.more ?? 0
  return (
    <ul className="flex flex-col gap-1.5 leading-normal">
      {preview.notes?.map((note, index) => (
        // Two notes can read the same.
        // oxlint-disable-next-line react/no-array-index-key
        <li key={`note-${index}`} className="flex min-w-0 flex-col items-start">
          <span dir="auto" className="max-w-full text-base font-medium break-words">
            {note.term}
          </span>
          {note.detail && (
            <span dir="auto" className="max-w-full truncate text-muted-foreground">
              {note.detail}
            </span>
          )}
        </li>
      ))}
      {preview.changes?.map((change, index) => (
        // A note can change one field the same way twice.
        // oxlint-disable-next-line react/no-array-index-key
        <li key={`change-${index}`} className="flex min-w-0 flex-col items-start gap-0.5">
          <span className="max-w-full break-words">
            <span dir="auto" className="text-base font-medium">
              {change.term}
            </span>
            <span className="text-muted-foreground">{` · ${change.field}`}</span>
          </span>
          {change.before && (
            <span
              dir="auto"
              className="max-w-full break-words text-muted-foreground line-through decoration-muted-foreground/60"
            >
              {change.before}
            </span>
          )}
          <span dir="auto" className="max-w-full text-base break-words">
            {change.after}
          </span>
        </li>
      ))}
      {preview.args && preview.args.length > 0 && (
        <li>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            {preview.args.map((arg) => (
              <div key={arg.name} className="contents">
                <dt className="text-muted-foreground">{arg.name}</dt>
                <dd dir="auto" className="max-w-full justify-self-start truncate font-mono">
                  {arg.value}
                </dd>
              </div>
            ))}
          </dl>
        </li>
      )}
      {more > 0 && <li className="text-muted-foreground">{countedMore(more)}</li>}
    </ul>
  )
}

/** One call: a blue shield (it waits for you), what it would do, then its rows under the words. */
function CallPreview({ part, first }: { part: ToolCallPart; first: boolean }) {
  const preview = previewOf(part)
  const hasRows = Boolean(
    preview.notes?.length || preview.changes?.length || preview.args?.length || preview.more,
  )
  return (
    <div className={cn("flex flex-col gap-2.5", !first && "border-t pt-3")}>
      <CardHeader className="flex gap-2">
        {/* The dark accent is a fill (Lc 31 on the panel); its 300 step stands out. */}
        <IconShieldQuestion className="mt-0.5 size-4 shrink-0 text-accent dark:text-[var(--rf-cornflower-300)]" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <CardTitle className="text-base leading-normal font-semibold group-data-[size=sm]/card:text-base">
            {callTitle(part)}
          </CardTitle>
          {preview.notebase && (
            <CardDescription className="leading-normal">
              {i18n.t("sidePanel.chat.approval.inNotebase", [preview.notebase])}
            </CardDescription>
          )}
        </div>
      </CardHeader>
      {hasRows && (
        // Under the title's words: 12px inside the card, the 16px icon, 8px after it.
        <CardContent className="pl-9">
          <CallRows preview={preview} />
        </CardContent>
      )}
    </div>
  )
}

/**
 * The calls of a step that wait for the user, on one card that answers them
 * all: what each would do, as the background read it from the call's own
 * arguments and the user's notes (`ChatCallPreview`). Without `onAnswer`
 * the card cannot be answered yet.
 */
export function ToolApprovalCard({
  calls,
  onAnswer,
}: {
  calls: readonly ToolCallPart[]
  onAnswer?: (answer: ApprovalAnswer) => void
}) {
  // One answer a card: the turn that takes it replaces the card. A request
  // that ends with the card still there did not get the answer through, and
  // the card can be answered again.
  const answerable = onAnswer !== undefined
  const [answered, setAnswered] = useState(false)
  const [wasAnswerable, setWasAnswerable] = useState(answerable)
  if (answerable !== wasAnswerable) {
    setWasAnswerable(answerable)
    if (answerable) setAnswered(false)
  }
  const disabled = !answerable || answered
  const answer = (choice: ApprovalAnswer) => {
    if (!onAnswer || answered) return
    setAnswered(true)
    onAnswer(choice)
  }
  const deletes = calls.some((call) => getToolName(call) === "delete_notes")

  return (
    <Card size="sm" className="gap-3 rounded-lg border ring-0">
      {calls.map((call, index) => (
        <CallPreview key={call.toolCallId} part={call} first={index === 0} />
      ))}
      {deletes && (
        // Only the icon is red: the words are read, not alarmed at.
        <CardContent className="flex items-start gap-2 pl-9 leading-normal">
          <IconAlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          <span>{i18n.t("sidePanel.chat.approval.irreversible")}</span>
        </CardContent>
      )}
      {/* Three buttons that wrap from the left, so none sits alone on the right. */}
      <CardFooter className="flex-wrap gap-2 border-t-0 bg-transparent pt-0">
        <Button size="sm" disabled={disabled} onClick={() => answer("once")}>
          {i18n.t("sidePanel.chat.approval.allowOnce")}
        </Button>
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => answer("always")}>
          {i18n.t("sidePanel.chat.approval.allowAlways")}
        </Button>
        <Button
          size="sm"
          variant="ghost-secondary"
          disabled={disabled}
          onClick={() => answer("deny")}
        >
          {i18n.t("sidePanel.chat.approval.deny")}
        </Button>
      </CardFooter>
    </Card>
  )
}
