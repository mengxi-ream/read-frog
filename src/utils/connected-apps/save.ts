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

function buildPayload(
  action: SelectionToolbarCustomAction,
  app: ConnectedAppId,
  results: readonly Record<string, unknown>[],
  origin: NoteOriginInput | null | undefined,
): ConnectedAppSavePayload | null {
  if (app === "anki") {
    return action.anki ? buildAnkiSavePayload(action, action.anki, results, origin) : null
  }
  return action.maimemo?.notepadId
    ? buildMaimemoSavePayload(action, action.maimemo, action.maimemo.notepadId, results)
    : null
}

/** Has the background, which alone reaches them, save results to Anki or Maimemo. */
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
  const payload = canSaveToConnectedApp(connected, action, app)
    ? buildPayload(action, app, results, origin)
    : null
  if (!payload) return { ok: false, error: { kind: "needs_setup", reason: "not_connected" } }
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
    return await sendMessage("saveToConnectedApp", { payload })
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
