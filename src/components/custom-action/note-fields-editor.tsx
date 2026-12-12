import type { NoteEditField, NoteEdits, NoteValues } from "@/utils/notebase/note-edit"
import { IconPencil } from "@tabler/icons-react"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import { Button, buttonVariants } from "@/components/ui/base-ui/button"
import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import {
  SelectionPopoverTooltip,
  useSelectionTooltipState,
} from "@/components/ui/selection-popover/selection-tooltip"
import {
  AutoFitTextarea,
  focusAtEnd,
  textEditKeyHandlers,
} from "@/components/ui/selection-popover/text-edit"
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

function FieldTextarea({
  field,
  text,
  invalid,
  readOnly,
  describedBy,
  onTextChange,
  ref,
}: {
  field: NoteEditField
  text: string
  invalid: boolean
  readOnly: boolean
  describedBy: string
  onTextChange: (text: string) => void
  ref?: React.Ref<HTMLTextAreaElement>
}) {
  const id = useId()

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {field.label}
      </label>
      <AutoFitTextarea
        ref={ref}
        id={id}
        value={text}
        inputMode={field.type === "number" ? "decimal" : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        readOnly={readOnly}
        className="max-h-40"
        onChange={(event) => onTextChange(event.target.value)}
      />
    </div>
  )
}

/**
 * A note's saved fields, to edit before it is saved. Enter finishes editing
 * (`onDone`): the card then shows the edits, and Save stays a press of its
 * own. Shift+Enter starts a new line, and Escape puts back the text the editor
 * opened with (`onCancel`); see textEditKeyHandlers.
 */
export function NoteFieldsEditor({
  fields,
  note,
  edits,
  invalidFieldNames,
  readOnly = false,
  onEditsChange,
  onDone,
  onCancel,
  className,
}: {
  /** The fields to edit, from getEditableNoteFields. */
  fields: readonly NoteEditField[]
  note: NoteValues
  edits: NoteEdits | undefined
  invalidFieldNames: readonly string[]
  /** While the note is being saved: what is typed then would not be saved. */
  readOnly?: boolean
  onEditsChange: (edits: NoteEdits) => void
  onDone: () => void
  /** With the edits the editor opened with, to put back. */
  onCancel: (editsWhenOpened: NoteEdits | undefined) => void
  className?: string
}) {
  const hintId = useId()
  const [editsWhenOpened] = useState(edits)
  const firstFieldRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    focusAtEnd(firstFieldRef.current)
  }, [])

  return (
    <div
      data-slot="note-fields-editor"
      className={cn("flex flex-col gap-3", className)}
      {...textEditKeyHandlers({ onDone, onCancel: () => onCancel(editsWhenOpened) })}
    >
      {fields.map((field, index) => (
        <FieldTextarea
          key={field.name}
          ref={index === 0 ? firstFieldRef : undefined}
          field={field}
          text={edits?.[field.name] ?? noteValueToText(note[field.name])}
          invalid={invalidFieldNames.includes(field.name)}
          readOnly={readOnly}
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
            {i18n.t("noteEdit.hintDone")}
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

/** Opens and closes a note's editor. What a close keeps is the host's to decide. */
export function EditNoteButton({
  pressed,
  onPressedChange,
}: {
  pressed: boolean
  onPressedChange: (pressed: boolean) => void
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
            buttonVariants({ variant: "ghost-secondary", size: "icon-sm" }),
            "aria-pressed:bg-secondary aria-pressed:text-foreground",
          )}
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
