import type { NoteOriginInput } from "@read-frog/definitions"
import type { NoteSuggestionSessionResult } from "./use-note-suggestion"
import type { NoteEditField, NoteEdits, NoteValues } from "@/utils/notebase/note-edit"
import { IconBookmarkPlus } from "@tabler/icons-react"
import { useAtom } from "jotai"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { EditNoteButton, NoteFieldsEditor } from "@/components/custom-action/note-fields-editor"
import { useNoteEdits } from "@/components/custom-action/use-note-edits"
import { useSaveToNotebase } from "@/components/custom-action/use-save-to-notebase"
import { Button } from "@/components/ui/base-ui/button"
import { Checkbox } from "@/components/ui/base-ui/checkbox"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/base-ui/field"
import { Label } from "@/components/ui/base-ui/label"
import { Switch } from "@/components/ui/base-ui/switch"
import { toastManager } from "@/components/ui/base-ui/toast"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { trackNoteSuggestionEvent } from "@/utils/note-suggestion/analytics"
import {
  applyNoteEdits,
  getEditableNoteFields,
  getSavedNoteFields,
} from "@/utils/notebase/note-edit"
import { getOutputSchemaFingerprint } from "@/utils/notebase/pending-save"

function formatNoteValue(value: unknown): string | null {
  if (typeof value === "number") {
    return String(value)
  }

  const text = typeof value === "string" ? value.trim() : ""
  return text.length > 0 ? text : null
}

function NoteRow({
  note,
  editedValues,
  editableFields,
  edits,
  invalidFieldNames,
  editing,
  checkboxId,
  checked,
  disabled,
  primaryFieldName,
  secondaryFieldNames,
  onCheckedChange,
  onEditingChange,
  onEditsChange,
  onSubmit,
}: {
  note: NoteValues
  /** The note with the reader's edits, as the row shows it and Save keeps it. */
  editedValues: NoteValues
  editableFields: NoteEditField[]
  edits: NoteEdits | undefined
  invalidFieldNames: string[]
  editing: boolean
  checkboxId: string
  checked: boolean
  disabled: boolean
  primaryFieldName: string
  secondaryFieldNames: string[]
  onCheckedChange: (checked: boolean) => void
  onEditingChange: (editing: boolean) => void
  onEditsChange: (edits: NoteEdits | undefined) => void
  onSubmit: () => void
}) {
  const primaryValue = formatNoteValue(editedValues[primaryFieldName])
  const secondaryValue = secondaryFieldNames
    .map((fieldName) => formatNoteValue(editedValues[fieldName]))
    .find((value) => value !== null)

  return (
    <div className="space-y-2">
      <div className="flex items-start gap-1">
        <FieldLabel htmlFor={checkboxId} className="min-w-0 flex-1">
          <Field
            orientation="horizontal"
            data-disabled={disabled || undefined}
            className="gap-2 p-2!"
          >
            <Checkbox
              id={checkboxId}
              checked={checked}
              disabled={disabled}
              onCheckedChange={onCheckedChange}
            />
            <FieldContent className="min-w-0 gap-0.5">
              <FieldTitle className="break-words">{primaryValue}</FieldTitle>
              {secondaryValue && (
                <FieldDescription className="text-xs break-words">
                  {secondaryValue}
                </FieldDescription>
              )}
            </FieldContent>
          </Field>
        </FieldLabel>
        {editableFields.length > 0 && (
          <EditNoteButton
            size="icon-xs"
            className="mt-1.5"
            pressed={editing}
            disabled={disabled}
            onPressedChange={onEditingChange}
          />
        )}
      </div>
      {editing && (
        <NoteFieldsEditor
          className="rounded-lg border bg-background p-3"
          fields={editableFields}
          note={note}
          edits={edits}
          invalidFieldNames={invalidFieldNames}
          onEditsChange={onEditsChange}
          onSubmit={onSubmit}
          onCancel={(editsWhenOpened) => {
            onEditsChange(editsWhenOpened)
            onEditingChange(false)
          }}
        />
      )}
    </div>
  )
}

export function NoteSuggestionCard({
  suggestion,
  markShownOnce,
  noteOrigin,
}: {
  suggestion: NoteSuggestionSessionResult
  markShownOnce: (sessionKey: string) => boolean
  /** Where the translated selection was made. */
  noteOrigin: NoteOriginInput | null
}) {
  const { sessionKey, validated, actionSnapshot, firedAt, analyticsProvider } = suggestion
  const [selectionToolbar, setSelectionToolbar] = useAtom(configFieldsAtomMap.selectionToolbar)
  const { save, isSaving } = useSaveToNotebase()
  const noteEdits = useNoteEdits(validated.notes)
  // The fields the save writes are the live action's: its connection decides
  // them, and Save goes through it.
  const liveActionForFields =
    findSelectionToolbarAction(selectionToolbar, actionSnapshot.id) ?? actionSnapshot
  const savedFields = useMemo(() => getSavedNoteFields(liveActionForFields), [liveActionForFields])
  const [saveState, setSaveState] = useState<"idle" | "saved" | "stale">("idle")
  // Save re-enables after a failed save or a dismissed dialog; a retry is not
  // another acceptance.
  const acceptanceTrackedRef = useRef(false)
  const checkboxBaseId = useId()
  const [selectedNoteIndexes, setSelectedNoteIndexes] = useState(
    () => new Set(validated.notes.map((_note, index) => index)),
  )

  useEffect(() => {
    if (!markShownOnce(sessionKey)) {
      return
    }

    trackNoteSuggestionEvent({
      action_id: "suggestion_shown",
      startedAt: firedAt,
      provider: analyticsProvider,
    })
  }, [markShownOnce, sessionKey, firedAt, analyticsProvider])

  const primaryFieldName = actionSnapshot.outputSchema[0]?.name
  if (!primaryFieldName) {
    return null
  }
  // Secondary line preference: the AI-designated summary field first (it
  // knows which field explains the term, whatever the user named it), then
  // definition-like fields (dictionary template's stable ids), then schema
  // order. Later entries only show when earlier ones are empty.
  const aiSummaryFieldName = validated.summaryFieldName
  const secondaryFields = actionSnapshot.outputSchema.slice(1)
  const secondaryFieldNames = [
    ...secondaryFields.filter((field) => field.name === aiSummaryFieldName),
    ...secondaryFields.filter(
      (field) => field.name !== aiSummaryFieldName && field.id.includes("definition"),
    ),
    ...secondaryFields.filter(
      (field) => field.name !== aiSummaryFieldName && !field.id.includes("definition"),
    ),
  ].map((field) => field.name)
  const notes = validated.notes.map((note, index) => {
    const editableFields = getEditableNoteFields(savedFields, note)
    return {
      note,
      editableFields,
      ...applyNoteEdits(note, noteEdits.edits[index], editableFields),
    }
  })
  const selectedNotes = notes.filter((_note, index) => selectedNoteIndexes.has(index))
  const hasInvalidEdit = selectedNotes.some((note) => note.invalidFieldNames.length > 0)

  const setNoteSelected = (index: number, selected: boolean) => {
    setSelectedNoteIndexes((currentIndexes) => {
      const nextIndexes = new Set(currentIndexes)
      if (selected) {
        nextIndexes.add(index)
      } else {
        nextIndexes.delete(index)
      }
      return nextIndexes
    })
  }

  const handleSave = async () => {
    const liveAction = findSelectionToolbarAction(selectionToolbar, actionSnapshot.id)
    if (
      !liveAction ||
      getOutputSchemaFingerprint(liveAction.outputSchema) !==
        getOutputSchemaFingerprint(actionSnapshot.outputSchema)
    ) {
      toastManager.add({ type: "error", title: i18n.t("noteSuggestion.staleSuggestion") })
      setSaveState("stale")
      return
    }

    // Accepting is the click. Whether the notes reached the Notebase, possibly
    // after a login round trip, is reported by note_save.
    if (!acceptanceTrackedRef.current) {
      acceptanceTrackedRef.current = true
      trackNoteSuggestionEvent({
        action_id: "suggestion_accepted",
        startedAt: firedAt,
        action_name: liveAction.name,
        provider: analyticsProvider,
      })
    }
    const outcome = await save({
      action: liveAction,
      results: selectedNotes.map((note) => note.values),
      editedNoteCount: selectedNotes.filter((note) => note.edited).length,
      analyticsSource: "note_suggestion",
      origin: noteOrigin,
    })
    if (outcome !== "failed") {
      noteEdits.setEditingIndex(null)
    }
    if (outcome === "saved") {
      setSaveState("saved")
    }
  }

  const isInteractionDisabled = isSaving || saveState !== "idle"
  const isButtonDisabled = isInteractionDisabled || selectedNotes.length === 0 || hasInvalidEdit
  const buttonLabel = isSaving
    ? i18n.t("action.saveToNotebaseSaving")
    : saveState === "saved"
      ? i18n.t("noteSuggestion.saved")
      : i18n.t("noteSuggestion.save")

  return (
    <div
      data-slot="note-suggestion-card"
      className="notranslate mx-4 mb-4 space-y-2 rounded-lg border bg-muted/40 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
          <IconBookmarkPlus className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{i18n.t("noteSuggestion.title")}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Switch
            id="note-suggestion-toggle"
            size="sm"
            checked={selectionToolbar.noteSuggestion.enabled}
            onCheckedChange={(checked) => {
              void setSelectionToolbar({
                noteSuggestion: { ...selectionToolbar.noteSuggestion, enabled: checked },
              })
            }}
          />
          <Label
            htmlFor="note-suggestion-toggle"
            className="text-xs font-normal text-muted-foreground"
          >
            {i18n.t("noteSuggestion.toggleLabel")}
          </Label>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{i18n.t("noteSuggestion.description")}</p>
      <div className="space-y-1">
        {notes.map((note, index) => (
          <NoteRow
            // oxlint-disable-next-line react/no-array-index-key -- notes are a stable per-session snapshot
            key={index}
            note={note.note}
            editedValues={note.values}
            editableFields={note.editableFields}
            edits={noteEdits.edits[index]}
            invalidFieldNames={note.invalidFieldNames}
            editing={noteEdits.editingIndex === index && !isInteractionDisabled}
            checkboxId={`${checkboxBaseId}-${index}`}
            checked={selectedNoteIndexes.has(index)}
            disabled={isInteractionDisabled}
            primaryFieldName={primaryFieldName}
            secondaryFieldNames={secondaryFieldNames}
            onCheckedChange={(checked) => setNoteSelected(index, checked)}
            onEditingChange={(editing) => {
              // A note worth fixing is one to save.
              if (editing) setNoteSelected(index, true)
              noteEdits.setEditingIndex(editing ? index : null)
            }}
            onEditsChange={(edits) => noteEdits.setEdits(index, edits)}
            onSubmit={() => {
              if (!isButtonDisabled) void handleSave()
            }}
          />
        ))}
      </div>
      <div className="flex justify-end">
        <Button
          type="button"
          variant="brand"
          size="sm"
          disabled={isButtonDisabled}
          onClick={() => void handleSave()}
        >
          {buttonLabel}
        </Button>
      </div>
    </div>
  )
}
