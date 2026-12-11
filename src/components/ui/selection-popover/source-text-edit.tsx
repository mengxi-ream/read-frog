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
// picked up with a word, a word cut short. The fix is what the next run works
// on, and only Regenerate runs it: confirming the edit (✓) changes the text
// on show, and the answer below stays the one made from the old text until
// then. Regenerate is highlighted meanwhile.
//
// Apart from editing a note before it is saved: that one changes what an
// answer saves, and never runs anything; this one changes what the next
// answer is about. The answer, and the selection fields it carries, stay the
// run's until the next run.

export interface SourceTextEdit {
  /** The text to show, copy and read aloud: the edited text once confirmed. */
  text: string | null
  /** The confirmed edit, for Regenerate to run on; null when there is none. */
  draft: string | null
  editing: boolean
  setEditing: (editing: boolean) => void
  /** Confirms the edit; text that reads as the run's is no edit. */
  commit: (text: string) => void
}

interface SourceTextEditState {
  runKey: unknown
  draft: string | null
  editing: boolean
}

/**
 * The reader's edit of `runText`, the text the card's answer was made from.
 * The edit belongs to one run: when `runKey` changes (a regenerate, which
 * runs on it, or a new selection), it is dropped and the editor closes.
 */
export function useSourceTextEdit(runText: string | null, runKey: unknown): SourceTextEdit {
  const [state, setState] = useState<SourceTextEditState>({
    runKey,
    draft: null,
    editing: false,
  })
  let current = state
  if (!Object.is(state.runKey, runKey)) {
    current = { runKey, draft: null, editing: false }
    setState(current)
  }

  const setEditing = useCallback((editing: boolean) => {
    setState((prev) => ({ ...prev, editing }))
  }, [])

  const commit = useCallback(
    (text: string) => {
      const edited = text.trim()
      setState((prev) => ({
        ...prev,
        editing: false,
        draft: edited === "" || edited === runText?.trim() ? null : edited,
      }))
    },
    [runText],
  )

  return {
    text: current.draft ?? runText,
    draft: current.draft,
    editing: current.editing,
    setEditing,
    commit,
  }
}

/** Regenerate's look while the text on show is not the one its answer was made from. */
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
  text,
  onCommit,
  onCancel,
}: {
  text: string
  onCommit: (text: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(text)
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
        onChange={(event) => setValue(event.target.value)}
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
            text={edit.text ?? ""}
            onCommit={edit.commit}
            onCancel={() => edit.setEditing(false)}
          />
        ) : null
      }
    />
  )
}
