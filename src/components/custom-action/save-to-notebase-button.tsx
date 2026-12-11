import type { NoteOriginInput } from "@read-frog/definitions"
import type { RefObject } from "react"
import type { SaveToNotebaseOutcome } from "./use-save-to-notebase"
import type { SurfaceByFeature } from "@/types/analytics"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { IconBookmarkPlus } from "@tabler/icons-react"
import { useEffect } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { SELECTION_TOOLBAR_FOOTER_COMPACT_CLASSES } from "@/components/ui/selection-popover/selection-toolbar-footer-compact"
import { authClient } from "@/utils/auth/auth-client"
import { i18n } from "@/utils/i18n"
import { sanitizeCustomActionNotebaseConnection } from "@/utils/notebase/connection"
import { cn } from "@/utils/styles/utils"
import { useSaveToNotebase } from "./use-save-to-notebase"

export function SaveToNotebaseButton({
  action,
  failed,
  isRunning,
  result,
  edited = false,
  invalid = false,
  submitRef,
  onSavingChange,
  surface,
  getNoteOrigin,
  onSave,
}: {
  action: SelectionToolbarCustomAction
  /** The run ended in an error: `result` is only what streamed before it, so it is not saved. */
  failed: boolean
  isRunning: boolean
  /** The note to save, with any edits the reader made. */
  result: Record<string, unknown> | null
  /** Whether the reader changed `result` from the answer. */
  edited?: boolean
  /** An edit left a value the note cannot be saved with. */
  invalid?: boolean
  /** Set to the press while the button can be pressed, for a save by key. */
  submitRef?: RefObject<(() => void) | null>
  /** Told when a save starts and ends, for what must wait for it. */
  onSavingChange?: (saving: boolean) => void
  surface: SurfaceByFeature["note_save"]
  /** Where the note came from, read when the save starts. */
  getNoteOrigin?: () => NoteOriginInput | null
  /** After a press, with what became of it. */
  onSave?: (outcome: SaveToNotebaseOutcome) => void
}) {
  const connection = sanitizeCustomActionNotebaseConnection(
    action.notebaseConnection,
    action.outputSchema,
  )
  const { isPending: isSessionPending } = authClient.useSession()
  const { save, isSaving, isAuthenticated, hasCurrentAccount } = useSaveToNotebase()

  const handleClick = () => {
    if (!result) {
      return
    }

    void save({
      action,
      results: [result],
      editedNoteCount: edited ? 1 : 0,
      surface,
      origin: getNoteOrigin?.() ?? null,
    }).then((outcome) => onSave?.(outcome))
  }

  const isDisabled = connection
    ? isSessionPending ||
      isRunning ||
      failed ||
      !result ||
      invalid ||
      (isAuthenticated && !hasCurrentAccount) ||
      isSaving
    : isSessionPending || isRunning || failed || !result || invalid

  useEffect(() => {
    onSavingChange?.(isSaving)
  }, [isSaving, onSavingChange])

  useEffect(() => {
    if (!submitRef) return undefined
    submitRef.current = isDisabled ? null : handleClick
    return () => {
      submitRef.current = null
    }
  })
  const label =
    connection && isSaving ? i18n.t("action.saveToNotebaseSaving") : i18n.t("action.saveToNotebase")

  // Shrinks with the footer: the label truncates, then gives way to an icon.
  return (
    <Button
      type="button"
      variant="brand"
      size="sm"
      className={cn("min-w-0 shrink", SELECTION_TOOLBAR_FOOTER_COMPACT_CLASSES.button)}
      title={label}
      disabled={isDisabled}
      onClick={handleClick}
    >
      <IconBookmarkPlus className={SELECTION_TOOLBAR_FOOTER_COMPACT_CLASSES.icon} />
      <span className={cn("truncate", SELECTION_TOOLBAR_FOOTER_COMPACT_CLASSES.label)}>
        {label}
      </span>
    </Button>
  )
}
