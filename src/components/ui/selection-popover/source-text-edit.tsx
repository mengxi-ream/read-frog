import type { ComponentProps } from "react"
import { IconCheck, IconPencil, IconX } from "@tabler/icons-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { SelectionSourceContent } from "./selection-source-content"
import { SelectionPopoverTooltip, useSelectionTooltipState } from "./selection-tooltip"
import { AutoFitTextarea, focusAtEnd, textEditKeyHandlers } from "./text-edit"

// Fixing the selected text at the top of a selection card: a stray character
// picked up with a word, a word cut short. Only Regenerate runs a fix:
// confirming it (✓) changes the text on show, and the answer below stays the
// one made from the old text, with Regenerate highlighted, until then.
// Regenerate pressed with the editor still open runs on what it holds.
//
// Apart from editing a note before it is saved: that one changes what an
// answer saves, and never runs anything; this one changes what the next
// answer is about. The answer, and the selection fields it carries, stay the
// run's until the next run.

export interface SourceTextEdit {
  /** The text to show, copy and read aloud: the confirmed fix, else the run's text. */
  text: string | null
  /**
   * The text Regenerate runs on in place of the run's: what the open editor
   * holds, else the confirmed fix. Null when that reads as the run's text.
   */
  next: string | null
  editing: boolean
  setEditing: (editing: boolean) => void
  /** What the open editor holds. */
  typed: string
  setTyped: (text: string) => void
  /** Confirms a fix and closes the editor; text that reads as the run's is no fix. */
  commit: (text: string) => void
}

// A fix as kept: trimmed, and null for no text or text that reads as the run's.
function toFix(text: string, runText: string | null) {
  const fixed = text.trim()
  return fixed === "" || fixed === runText?.trim() ? null : fixed
}

interface SourceTextEditState {
  runKey: unknown
  draft: string | null
  editing: boolean
  typed: string
}

/**
 * The reader's fix of `runText`, the text the card's answer was made from.
 * A fix lasts until `runKey` changes: a regenerate (which runs it) or a new
 * selection. Pass a key that only those change: a run on the old text for
 * another reason, such as a new target language or provider, keeps the fix.
 */
export function useSourceTextEdit(runText: string | null, runKey: unknown): SourceTextEdit {
  const [state, setState] = useState<SourceTextEditState>({
    runKey,
    draft: null,
    editing: false,
    typed: "",
  })
  let current = state
  if (!Object.is(state.runKey, runKey)) {
    current = { runKey, draft: null, editing: false, typed: "" }
    setState(current)
  }

  const setEditing = useCallback(
    (editing: boolean) => {
      setState((prev) => ({
        ...prev,
        editing,
        // The editor opens on the text on show.
        typed: editing ? (prev.draft ?? runText ?? "") : prev.typed,
      }))
    },
    [runText],
  )

  const setTyped = useCallback((typed: string) => {
    setState((prev) => ({ ...prev, typed }))
  }, [])

  const commit = useCallback(
    (text: string) => {
      setState((prev) => ({ ...prev, editing: false, draft: toFix(text, runText) }))
    },
    [runText],
  )

  return {
    text: current.draft ?? runText,
    // An emptied editor is no text to run on: the confirmed fix stands.
    next:
      current.editing && current.typed.trim() !== ""
        ? toFix(current.typed, runText)
        : current.draft,
    editing: current.editing,
    setEditing,
    typed: current.typed,
    setTyped,
    commit,
  }
}

/** Regenerate's look while it would run on a text other than its answer's (`next` is set). */
export const EDITED_SOURCE_REGENERATE_CLASS_NAME = buttonVariants({
  variant: "outline-accent",
  size: "icon-sm",
})

function TooltipIconButton({
  label,
  className,
  onClick,
  disabled,
  children,
}: {
  label: string
  className?: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  const {
    handlePress,
    onOpenChange: handleTooltipOpenChange,
    open: tooltipOpen,
  } = useSelectionTooltipState()

  return (
    <SelectionPopoverTooltip
      content={label}
      open={tooltipOpen}
      onOpenChange={handleTooltipOpenChange}
      render={
        <button
          type="button"
          className={cn(buttonVariants({ variant: "ghost-secondary", size: "icon-sm" }), className)}
          disabled={disabled}
          aria-label={label}
          title={label}
          onClick={() => {
            handlePress()
            onClick()
          }}
        />
      }
    >
      {children}
    </SelectionPopoverTooltip>
  )
}

/** The selected text in a box to fix, with cancel (✗, Escape) and confirm (✓, Enter). */
export function SourceTextEditor({
  value,
  onChange,
  onCommit,
  onCancel,
}: {
  value: string
  onChange: (text: string) => void
  onCommit: (text: string) => void
  onCancel: () => void
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const empty = value.trim() === ""
  const submit = () => {
    if (!empty) onCommit(value)
  }

  useEffect(() => {
    focusAtEnd(textareaRef.current)
  }, [])

  return (
    <div
      data-slot="source-text-editor"
      className="space-y-2"
      {...textEditKeyHandlers({ onSubmit: submit, onCancel })}
    >
      <AutoFitTextarea
        ref={textareaRef}
        value={value}
        aria-label={i18n.t("sourceEdit.edit")}
        className="max-h-32"
        onChange={(event) => onChange(event.target.value)}
      />
      <div className="flex items-center gap-1">
        <TooltipIconButton label={i18n.t("sourceEdit.cancel")} onClick={onCancel}>
          <IconX />
        </TooltipIconButton>
        <TooltipIconButton
          label={i18n.t("sourceEdit.done")}
          className="text-success hover:text-success"
          disabled={empty}
          onClick={submit}
        >
          <IconCheck />
        </TooltipIconButton>
      </div>
    </div>
  )
}

/** The selection card's source text, with a pencil after its speaker to fix it. */
export function EditableSelectionSource({
  edit,
  ...props
}: Omit<ComponentProps<typeof SelectionSourceContent>, "text" | "actions" | "editor"> & {
  edit: SourceTextEdit
}) {
  return (
    <SelectionSourceContent
      {...props}
      text={edit.text}
      actions={
        <TooltipIconButton label={i18n.t("sourceEdit.edit")} onClick={() => edit.setEditing(true)}>
          <IconPencil />
        </TooltipIconButton>
      }
      editor={
        edit.editing ? (
          <SourceTextEditor
            value={edit.typed}
            onChange={edit.setTyped}
            onCommit={edit.commit}
            onCancel={() => edit.setEditing(false)}
          />
        ) : null
      }
    />
  )
}
