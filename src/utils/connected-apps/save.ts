import type { NoteOriginInput } from "@read-frog/definitions"
import type { ConnectedAppStates } from "./action-settings"
import type { ConnectedAppSavePayload, ConnectedAppSaveResult } from "./types"
import type { ConnectedAppId } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { sendMessage } from "@/utils/message"
import { canSaveToConnectedApp, resolveMaimemoWordField } from "./action-settings"
import { buildAnkiSavePayload, buildMaimemoSavePayload } from "./payload"

/** The deck or the notepad the action saves to, by its name. */
export function getConnectedAppPlace(
  action: SelectionToolbarCustomAction,
  app: ConnectedAppId,
): string {
  return (app === "anki" ? action.anki?.deckName : action.maimemo?.notepadTitle) ?? ""
}

/**
 * What a save sends, and which results each of its notes or words stands for
 * (`resultIndexes`, by the note's or the word's place in the payload).
 */
function buildPayload(
  action: SelectionToolbarCustomAction,
  app: ConnectedAppId,
  results: readonly Record<string, unknown>[],
  origin: NoteOriginInput | null | undefined,
): { payload: ConnectedAppSavePayload; resultIndexes: number[][] } | null {
  if (app === "anki") {
    if (!action.anki) return null
    return {
      payload: buildAnkiSavePayload(action, action.anki, results, origin),
      // One note per result.
      resultIndexes: results.map((_, index) => [index]),
    }
  }
  return action.maimemo?.notepadId
    ? buildMaimemoSavePayload(action, action.maimemo, action.maimemo.notepadId, results)
    : null
}

/**
 * Has the background, which alone reaches them, save results to Anki or
 * Maimemo. What it says was not saved is by place in `results`: the
 * background answers by place in what was sent, where one word may stand for
 * several results.
 */
export async function saveResultsToConnectedApp({
  action,
  app,
  connected,
  results,
  origin,
}: {
  action: SelectionToolbarCustomAction
  app: ConnectedAppId
  connected: ConnectedAppStates
  /**
   * One record per note, keyed by output-field name. With none, Anki adds no note, but says
   * whether it can, and gets the deck and the note type it would need.
   */
  results: readonly Record<string, unknown>[]
  origin?: NoteOriginInput | null
}): Promise<ConnectedAppSaveResult> {
  const built = canSaveToConnectedApp(connected, action, app)
    ? buildPayload(action, app, results, origin)
    : null
  if (!built) return { ok: false, error: { kind: "needs_setup", reason: "not_connected" } }
  const { payload, resultIndexes } = built
  if (payload.app === "maimemo" && payload.words.length === 0) {
    return {
      ok: false,
      error: {
        kind: "rejected",
        reason: "empty_field",
        fieldName: resolveMaimemoWordField(action, action.maimemo)?.name,
      },
    }
  }
  try {
    const saved = await sendMessage("saveToConnectedApp", { payload })
    if (!saved.ok || !saved.notSaved) return saved
    const noteIndexes = saved.notSaved.noteIndexes
      .flatMap((index) => resultIndexes[index] ?? [])
      .toSorted((a, b) => a - b)
    // The answer as it came but for these indexes: its other fields are each app's own.
    return { ...saved, notSaved: { ...saved.notSaved, noteIndexes } }
  } catch (error) {
    return {
      ok: false,
      error: {
        kind: "unavailable",
        reason: "unknown",
        message: error instanceof Error ? error.message : undefined,
      },
    }
  }
}
