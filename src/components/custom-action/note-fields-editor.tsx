import type { KeyboardEvent } from "react"
import type { NoteEditField, NoteEdits, NoteValues } from "@/utils/notebase/note-edit"
import { IconPencil } from "@tabler/icons-react"
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { Button, buttonVariants } from "@/components/ui/base-ui/button"
import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import { Textarea } from "@/components/ui/base-ui/textarea"
import {
  SelectionPopoverTooltip,
  useSelectionTooltipState,
} from "@/components/ui/selection-popover/selection-tooltip"
import { i18n } from "@/utils/i18n"
import { noteValueToText } from "@/utils/notebase/note-edit"
import { formatHotkeyParts } from "@/utils/os"
import { cn } from "@/utils/styles/utils"

function Keys({ hotkey }: { hotkey: string }) {
  return (
    <KbdGroup>
      {formatHotkeyParts(hotkey).map((part) => (
        <Kbd key={part}>{part}</Kbd>
      ))}
    </KbdGroup>
  )
}

// Grows with its text up to the cap in its class, then scrolls: a word takes
// one line and a paragraph several, which `rows` cannot know.
function fitHeight(textarea: HTMLTextAreaElement) {
  textarea.style.height = "auto"
  const border = textarea.offsetHeight - textarea.clientHeight
  textarea.style.height = `${textarea.scrollHeight + border}px`
}

function FieldTextarea({
  field,
  text,
  invalid,
  describedBy,
  onTextChange,
  ref,
}: {
  field: NoteEditField
  text: string
  invalid: boolean
  describedBy: string
  onTextChange: (text: string) => void
  ref?: React.Ref<HTMLTextAreaElement>
}) {
  const id = useId()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  // After every render: the text can change from outside (Escape puts the old
  // text back), and so can the width it wraps in.
  useLayoutEffect(() => {
    if (textareaRef.current) fitHeight(textareaRef.current)
  })

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {field.label}
      </label>
      <Textarea
        ref={(node) => {
          textareaRef.current = node
          if (typeof ref === "function") ref(node)
          else if (ref) ref.current = node
        }}
        id={id}
        rows={1}
        value={text}
        inputMode={field.type === "number" ? "decimal" : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="max-h-40 min-h-8 resize-none py-1.5 leading-snug"
        onChange={(event) => onTextChange(event.target.value)}
      />
    </div>
  )
}

/**
 * A note's saved fields, to edit before it is saved. Enter saves (`onSubmit`),
 * Shift+Enter starts a new line, and Escape puts back the text the editor
 * opened with (`onCancel`). Keys stop here: what is typed is the reader's
 * text, so neither the popover nor the page's shortcuts (a video player's)
 * may act on it.
 */
export function NoteFieldsEditor({
  fields,
  note,
  edits,
  invalidFieldNames,
  onEditsChange,
  onSubmit,
  onCancel,
  className,
}: {
  /** The fields to edit, from getEditableNoteFields. */
  fields: readonly NoteEditField[]
  note: NoteValues
  edits: NoteEdits | undefined
  invalidFieldNames: readonly string[]
  onEditsChange: (edits: NoteEdits) => void
  onSubmit: () => void
  /** With the edits the editor opened with, to put back. */
  onCancel: (editsWhenOpened: NoteEdits | undefined) => void
  className?: string
}) {
  const hintId = useId()
  const [editsWhenOpened] = useState(edits)
  const firstFieldRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const textarea = firstFieldRef.current
    if (!textarea) return
    textarea.focus()
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
  }, [])

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation()
    // Enter and Escape also confirm or close an input method's candidates.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return

    if (event.key === "Escape") {
      event.preventDefault()
      onCancel(editsWhenOpened)
      return
    }
    // From a field only: Enter on the Cancel button presses it.
    if (event.key === "Enter" && !event.shiftKey && event.target instanceof HTMLTextAreaElement) {
      event.preventDefault()
      onSubmit()
    }
  }

  return (
    <div
      data-slot="note-fields-editor"
      className={cn("flex flex-col gap-3", className)}
      onKeyDown={handleKeyDown}
      onKeyUp={(event) => event.stopPropagation()}
    >
      {fields.map((field, index) => (
        <FieldTextarea
          key={field.name}
          ref={index === 0 ? firstFieldRef : undefined}
          field={field}
          text={edits?.[field.name] ?? noteValueToText(note[field.name])}
          invalid={invalidFieldNames.includes(field.name)}
          describedBy={hintId}
          onTextChange={(text) => onEditsChange({ ...edits, [field.name]: text })}
        />
      ))}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p
          id={hintId}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
        >
          <span className="inline-flex items-center gap-1.5">
            <Keys hotkey="Enter" />
            {i18n.t("noteEdit.hintSave")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Keys hotkey="Shift+Enter" />
            {i18n.t("noteEdit.hintNewLine")}
          </span>
        </p>
        <Button
          type="button"
          variant="ghost-secondary"
          size="xs"
          onClick={() => onCancel(editsWhenOpened)}
        >
          {i18n.t("noteEdit.cancel")}
          <Keys hotkey="Escape" />
        </Button>
      </div>
    </div>
  )
}

/** Opens and closes a note's editor; closing it keeps what was typed. */
export function EditNoteButton({
  pressed,
  disabled,
  onPressedChange,
  className,
  size = "icon-sm",
}: {
  pressed: boolean
  disabled?: boolean
  onPressedChange: (pressed: boolean) => void
  className?: string
  size?: "icon-sm" | "icon-xs"
}) {
  const {
    handlePress,
    onOpenChange: handleTooltipOpenChange,
    open: tooltipOpen,
  } = useSelectionTooltipState()
  const label = i18n.t("noteEdit.edit")

  const handleClick = useCallback(() => {
    handlePress()
    onPressedChange(!pressed)
  }, [handlePress, onPressedChange, pressed])

  return (
    <SelectionPopoverTooltip
      content={label}
      open={tooltipOpen}
      onOpenChange={handleTooltipOpenChange}
      render={
        <button
          type="button"
          className={cn(
            buttonVariants({ variant: "ghost-secondary", size }),
            "aria-pressed:bg-secondary aria-pressed:text-foreground",
            className,
          )}
          disabled={disabled}
          aria-pressed={pressed}
          aria-label={label}
          title={label}
          onClick={handleClick}
        />
      }
    >
      <IconPencil />
    </SelectionPopoverTooltip>
  )
}
