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

function NoteRows({ preview }: { preview: ChatCallPreview }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {preview.notes?.map((note, index) => (
        // Two notes can read the same.
        // oxlint-disable-next-line react/no-array-index-key
        <li key={index} className="flex min-w-0 flex-col">
          <span className="font-medium break-words">{note.term}</span>
          {note.detail && <span className="truncate text-muted-foreground">{note.detail}</span>}
        </li>
      ))}
    </ul>
  )
}

function ChangeRows({ preview }: { preview: ChatCallPreview }) {
  return (
    <ul className="flex flex-col gap-2">
      {preview.changes?.map((change, index) => (
        // A note can change one field the same way twice.
        // oxlint-disable-next-line react/no-array-index-key
        <li key={index} className="flex min-w-0 flex-col gap-0.5">
          <span className="break-words">
            <span className="font-medium">{change.term}</span>
            <span className="text-muted-foreground">{` · ${change.field}`}</span>
          </span>
          {change.before && (
            <span className="break-words text-muted-foreground line-through decoration-muted-foreground/60">
              {change.before}
            </span>
          )}
          <span className="break-words">{change.after}</span>
        </li>
      ))}
    </ul>
  )
}

function ArgumentRows({ preview }: { preview: ChatCallPreview }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
      {preview.args?.map((arg) => (
        <div key={arg.name} className="contents">
          <dt className="text-muted-foreground">{arg.name}</dt>
          <dd className="truncate font-mono text-xs leading-5">{arg.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function CallPreview({ part, first }: { part: ToolCallPart; first: boolean }) {
  const preview = previewOf(part)
  const more = preview.more ?? 0
  const hasRows = Boolean(preview.notes?.length || preview.changes?.length || preview.args?.length)
  return (
    <div className={cn("flex flex-col gap-2", !first && "border-t pt-3")}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <IconShieldQuestion className="size-4 shrink-0 text-muted-foreground" />
          {callTitle(part)}
        </CardTitle>
        {preview.notebase && (
          <CardDescription>
            {i18n.t("sidePanel.chat.approval.inNotebase", [preview.notebase])}
          </CardDescription>
        )}
      </CardHeader>
      {(hasRows || more > 0) && (
        <CardContent className="flex flex-col gap-1.5">
          {preview.notes && <NoteRows preview={preview} />}
          {preview.changes && <ChangeRows preview={preview} />}
          {preview.args && <ArgumentRows preview={preview} />}
          {more > 0 && <span className="text-muted-foreground">{countedMore(more)}</span>}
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
    // A border in place of the card's ring: the ring is drawn outside the
    // box, and a message list item (`content-visibility: auto`) clips what
    // its children draw outside it, which took the card's sides away.
    <Card size="sm" className="my-1 gap-3 border border-foreground/10 ring-0">
      {calls.map((call, index) => (
        <CallPreview key={call.toolCallId} part={call} first={index === 0} />
      ))}
      {deletes && (
        <CardContent className="flex items-start gap-1.5 text-destructive">
          <IconAlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>{i18n.t("sidePanel.chat.approval.irreversible")}</span>
        </CardContent>
      )}
      <CardFooter className="flex-wrap gap-2">
        <Button size="sm" disabled={disabled} onClick={() => answer("once")}>
          {i18n.t("sidePanel.chat.approval.allowOnce")}
        </Button>
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => answer("always")}>
          {i18n.t("sidePanel.chat.approval.allowAlways")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          disabled={disabled}
          onClick={() => answer("deny")}
        >
          {i18n.t("sidePanel.chat.approval.deny")}
        </Button>
      </CardFooter>
    </Card>
  )
}
