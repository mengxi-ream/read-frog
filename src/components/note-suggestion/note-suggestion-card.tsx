import type { NoteOriginInput } from "@read-frog/definitions"
import type { NoteSuggestionFeature, NoteSuggestionSessionResult } from "./use-note-suggestion"
import type { SaveToNotebaseOutcome } from "@/components/custom-action/use-save-to-notebase"
import type { SurfaceByFeature } from "@/types/analytics"
import type { SaveDestination } from "@/types/config/connected-apps"
import type { NoteSuggestionNoteRecord } from "@/utils/note-suggestion/types"
import { IconBookmarkPlus } from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { useEffect, useId, useRef, useState } from "react"
import { useSaveNote } from "@/components/custom-action/use-save-note"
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
import { useConnectedAppStates } from "@/hooks/use-maimemo-connected"
import { configAtom, writeConfigAtom } from "@/utils/atoms/config"
import { getEffectiveSaveDestination } from "@/utils/connected-apps/action-settings"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { isFeatureSwitchOn, setFeatureOn } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { trackNoteSuggestionEvent } from "@/utils/note-suggestion/analytics"
import { getOutputSchemaFingerprint } from "@/utils/notebase/pending-save"
import { cn } from "@/utils/styles/utils"

function formatNoteValue(value: string | number | null): string | null {
  if (value === null) {
    return null
  }

  const text = typeof value === "number" ? String(value) : value.trim()
  return text.length > 0 ? text : null
}

function NoteRow({
  note,
  checkboxId,
  checked,
  disabled,
  primaryFieldName,
  secondaryFieldNames,
  onCheckedChange,
}: {
  note: NoteSuggestionNoteRecord
  checkboxId: string
  checked: boolean
  disabled: boolean
  primaryFieldName: string
  secondaryFieldNames: string[]
  onCheckedChange: (checked: boolean) => void
}) {
  const primaryValue = formatNoteValue(note[primaryFieldName] ?? null)
  const secondaryValue = secondaryFieldNames
    .map((fieldName) => formatNoteValue(note[fieldName] ?? null))
    .find((value) => value !== null)

  return (
    <FieldLabel htmlFor={checkboxId}>
      <Field orientation="horizontal" data-disabled={disabled || undefined} className="gap-2 p-2!">
        <Checkbox
          id={checkboxId}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onCheckedChange}
        />
        <FieldContent className="min-w-0 gap-0.5">
          <FieldTitle dir="auto">{primaryValue}</FieldTitle>
          {secondaryValue && (
            <FieldDescription dir="auto" className="w-fit text-xs">
              {secondaryValue}
            </FieldDescription>
          )}
        </FieldContent>
      </Field>
    </FieldLabel>
  )
}

/** `feature`: the switch the card's header shows, the one that turned suggestions on there. */
export function NoteSuggestionCard({
  suggestion,
  markShownOnce,
  noteOrigin,
  feature,
  surface,
  className,
}: {
  suggestion: NoteSuggestionSessionResult
  markShownOnce: (sessionKey: string) => boolean
  /** Where the translated selection was made. */
  noteOrigin: NoteOriginInput | null
  feature: NoteSuggestionFeature
  surface: SurfaceByFeature["note_suggestion"]
  className?: string
}) {
  const { sessionKey, validated, actionSnapshot, firedAt, analyticsProvider } = suggestion
  const config = useAtomValue(configAtom)
  const writeConfig = useSetAtom(writeConfigAtom)
  const { selectionToolbar } = config
  const { save, isSaving, savingTo } = useSaveNote()
  const [saveState, setSaveState] = useState<"idle" | "saved" | "stale">("idle")
  // Where Save sends the notes: the action's default destination, as its own
  // save button. Kept from the save once it is done.
  const liveDestinationAction = findSelectionToolbarAction(selectionToolbar, actionSnapshot.id)
  // Maimemo's connection is the account's, asked only when it is the default;
  // until the answer, the default is taken at its word.
  const defaultsToMaimemo = liveDestinationAction?.saveDestination === "maimemo"
  const connected = useConnectedAppStates({
    enabled: defaultsToMaimemo,
    maimemoWhileUnknown: defaultsToMaimemo,
  })
  const defaultDestination: SaveDestination = liveDestinationAction
    ? getEffectiveSaveDestination(connected, liveDestinationAction)
    : "notebase"
  const [savedDestination, setSavedDestination] = useState<SaveDestination | null>(null)
  const destination = savedDestination ?? defaultDestination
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
      surface,
      startedAt: firedAt,
      provider: analyticsProvider,
    })
  }, [markShownOnce, sessionKey, firedAt, analyticsProvider, surface])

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
  const selectedNotes = validated.notes.filter((_note, index) => selectedNoteIndexes.has(index))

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
        surface,
        startedAt: firedAt,
        action_name: liveAction.name,
        provider: analyticsProvider,
      })
    }
    const markSaved = (outcome: SaveToNotebaseOutcome, savedTo: SaveDestination) => {
      if (outcome !== "saved") return
      setSavedDestination(savedTo)
      setSaveState("saved")
    }
    const outcome = await save({
      action: liveAction,
      results: selectedNotes,
      analyticsSource: "note_suggestion",
      surface,
      origin: noteOrigin,
      destination: defaultDestination,
      // Saved after all, from the failed save's toast: here or in the Notebase.
      onRetried: markSaved,
    })
    markSaved(outcome, defaultDestination)
  }

  const isInteractionDisabled = isSaving || saveState !== "idle"
  const isButtonDisabled = isInteractionDisabled || selectedNotes.length === 0
  const buttonLabel = isSaving
    ? i18n.t(`noteSuggestion.savingTo.${savingTo ?? destination}`)
    : saveState === "saved"
      ? i18n.t(`noteSuggestion.savedTo.${destination}`)
      : i18n.t("noteSuggestion.save")

  return (
    <div
      data-slot="note-suggestion-card"
      className={cn("notranslate space-y-2 rounded-lg border bg-muted/40 p-3", className)}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
          <IconBookmarkPlus className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{i18n.t("noteSuggestion.title")}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Switch
            id={`${checkboxBaseId}-toggle`}
            size="sm"
            checked={isFeatureSwitchOn(config, feature)}
            onCheckedChange={(checked) => {
              void writeConfig(setFeatureOn(feature, checked))
            }}
          />
          <Label
            htmlFor={`${checkboxBaseId}-toggle`}
            className="text-xs font-normal text-muted-foreground"
          >
            {i18n.t("noteSuggestion.toggleLabel")}
          </Label>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {i18n.t(`noteSuggestion.description.${destination}`)}
      </p>
      <div className="space-y-1">
        {validated.notes.map((note, index) => (
          <NoteRow
            // oxlint-disable-next-line react/no-array-index-key -- notes are a stable per-session snapshot
            key={index}
            note={note}
            checkboxId={`${checkboxBaseId}-${index}`}
            checked={selectedNoteIndexes.has(index)}
            disabled={isInteractionDisabled}
            primaryFieldName={primaryFieldName}
            secondaryFieldNames={secondaryFieldNames}
            onCheckedChange={(checked) => {
              setSelectedNoteIndexes((currentIndexes) => {
                const nextIndexes = new Set(currentIndexes)
                if (checked) {
                  nextIndexes.add(index)
                } else {
                  nextIndexes.delete(index)
                }
                return nextIndexes
              })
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
