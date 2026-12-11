import type { NoteSaveSurface } from "@read-frog/definitions"
import type { AnalyticsFailureReason, NoteSavePath, SurfaceByFeature } from "@/types/analytics"
import type { FeatureUsedEventInput } from "@/utils/analytics"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { createFeatureUsageContext, trackFeatureUsed } from "@/utils/analytics"
import { UNKNOWN_FEATURE_PROVIDER } from "@/utils/analytics-provider"

interface NoteSaveDetails {
  surface: SurfaceByFeature["note_save"]
  saveSource: NoteSaveSurface
  noteCount: number
}

export interface NoteSaveCompletion extends NoteSaveDetails {
  path: NoteSavePath
  isGuide: boolean
  /** When the user clicked save, so latency covers any login round trip. */
  startedAt: number
  /** Set when the save failed. */
  failureReason?: AnalyticsFailureReason
}

/** The user asked to save; whether the notes reached the server is reported separately. */
export function trackNoteSaveRequested({
  surface,
  saveSource,
  noteCount,
  editedNoteCount,
}: NoteSaveDetails & {
  /** How many of the notes the user edited before saving. */
  editedNoteCount: number
}): void {
  void trackFeatureUsed({
    ...createFeatureUsageContext(ANALYTICS_FEATURE.NOTE_SAVE, surface),
    ...UNKNOWN_FEATURE_PROVIDER,
    action_id: "save_requested",
    save_source: saveSource,
    note_count: noteCount,
    edited_note_count: editedNoteCount,
    outcome: "success",
  })
}

export function createNoteSaveCompletedEvent(
  completion: NoteSaveCompletion,
): FeatureUsedEventInput {
  const event = {
    ...createFeatureUsageContext(
      ANALYTICS_FEATURE.NOTE_SAVE,
      completion.surface,
      completion.startedAt,
    ),
    ...UNKNOWN_FEATURE_PROVIDER,
    action_id: "save_completed" as const,
    save_source: completion.saveSource,
    note_count: completion.noteCount,
    path: completion.path,
    is_guide: completion.isGuide,
  }

  return completion.failureReason
    ? { ...event, outcome: "failure", failure_reason: completion.failureReason }
    : { ...event, outcome: "success" }
}

const completionListeners = new Set<(completion: NoteSaveCompletion) => void>()

/**
 * Hears every save that finishes in this content script, as the subtitles' daily counts do
 * for notes saved from a subtitle lookup. Returns the unsubscribe.
 */
export function onNoteSaveCompleted(listener: (completion: NoteSaveCompletion) => void) {
  completionListeners.add(listener)
  return () => {
    completionListeners.delete(listener)
  }
}

/** For saves that finish in a content script; the background reports its own. */
export function trackNoteSaveCompleted(completion: NoteSaveCompletion): void {
  void trackFeatureUsed(createNoteSaveCompletedEvent(completion))
  for (const listener of completionListeners) {
    listener(completion)
  }
}
