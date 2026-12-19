import type {
  AnkiSavePayload,
  ConnectedAppError,
  ConnectedAppRequestDeps,
  ConnectedAppSaveSuccess,
} from "../types"
import { isAnkiConnectUrl } from "@/types/config/connected-apps"
import { isRecord, readJson, requestConnectedApp } from "../request"
import { ConnectedAppRequestError } from "../types"
import { buildDefaultAnkiCardTemplate } from "./note-type"

// AnkiConnect's legacy API: one POST per action to the add-on's address. Not
// its newer `/api/v1`: many readers run older versions of the add-on, which
// only have this one. AnkiConnect's default `webCorsOriginList` lets every
// extension origin in without asking (checked 2026-12-14).

const ANKI_CONNECT_VERSION = 6

/**
 * Per request, for a save. AnkiConnect holds a request behind work on the
 * collection, such as a sync, for up to 30 s before it answers that it is
 * busy: a save waits for that answer instead of giving up first. An Anki
 * that isn't running refuses the connection at once.
 */
export const ANKI_SAVE_REQUEST_TIMEOUT_MS = 40_000

export interface AnkiConnection {
  url: string
  /** AnkiConnect's API key, when the reader set one there. */
  key?: string
}

// AnkiConnect's own messages, which are all it says about a failure.
const DUPLICATE_RE = /cannot create note because it is a duplicate/i
const EMPTY_RE = /cannot create note because it is empty/i
const BAD_KEY_RE = /valid api key must be provided/i
const MODEL_MISSING_RE = /model was not found/i
const MODEL_EXISTS_RE = /model name already exists/i
// Anki is open, but no collection is: on the profile picker, switching
// profiles, or in a full sync.
const NO_COLLECTION_RE = /collection is not available/i
// Work on the collection, such as a sync, held the request for 30 s.
const BUSY_RE = /collection (?:lifecycle )?operation is active/i
// An action this AnkiConnect doesn't have: it is too old.
const UNSUPPORTED_RE = /unsupported action/i

function classifyAnkiError(message: string): ConnectedAppError {
  if (BAD_KEY_RE.test(message)) return { kind: "needs_setup", reason: "bad_key", message }
  if (MODEL_MISSING_RE.test(message)) {
    return { kind: "needs_setup", reason: "model_missing", message }
  }
  if (UNSUPPORTED_RE.test(message)) {
    return { kind: "needs_setup", reason: "addon_outdated", message }
  }
  if (NO_COLLECTION_RE.test(message)) {
    return { kind: "unavailable", reason: "collection_unavailable", message }
  }
  if (BUSY_RE.test(message)) return { kind: "unavailable", reason: "busy", message }
  if (EMPTY_RE.test(message)) return { kind: "rejected", reason: "empty_field", message }
  return { kind: "rejected", reason: "unknown", message }
}

/** One AnkiConnect action. Its `error`, when it has one, is thrown as is (classified). */
export async function invokeAnki(
  deps: ConnectedAppRequestDeps,
  connection: AnkiConnection,
  action: string,
  params?: Record<string, unknown>,
): Promise<unknown> {
  if (!isAnkiConnectUrl(connection.url)) {
    throw new ConnectedAppRequestError({ kind: "needs_setup", reason: "bad_url" })
  }
  const response = await requestConnectedApp(
    deps,
    connection.url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        version: ANKI_CONNECT_VERSION,
        ...(params && { params }),
        ...(connection.key && { key: connection.key }),
      }),
    },
    "not_running",
  )
  // AnkiConnect answers every action but requestPermission with an empty 403
  // when this extension's origin isn't one it lets in (`webCorsOriginList`).
  if (response.status === 403) {
    throw new ConnectedAppRequestError({
      kind: "needs_setup",
      reason: "permission_denied",
      message: "AnkiConnect answered HTTP 403",
    })
  }
  const body = await readJson(response)
  if (!response.ok || !isRecord(body) || !("result" in body)) {
    throw new ConnectedAppRequestError({
      kind: "unavailable",
      reason: "not_running",
      message: `AnkiConnect answered HTTP ${response.status}`,
    })
  }
  if (typeof body.error === "string" && body.error !== "") {
    throw new ConnectedAppRequestError(classifyAnkiError(body.error))
  }
  return body.result
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : []
}

/**
 * Whether AnkiConnect lets this extension in, with the key it needs: the
 * check behind "Connect", and behind the status the settings show once
 * connected. `requestPermission` takes no key, so `version` (which does)
 * checks the key. An AnkiConnect without `requestPermission`, or with an
 * older API, is too old.
 */
export async function probeAnki(
  deps: ConnectedAppRequestDeps,
  connection: AnkiConnection,
): Promise<void> {
  const permission = await invokeAnki(deps, { url: connection.url }, "requestPermission")
  if (!isRecord(permission) || permission.permission !== "granted") {
    throw new ConnectedAppRequestError({ kind: "needs_setup", reason: "permission_denied" })
  }
  if (typeof permission.version === "number" && permission.version < ANKI_CONNECT_VERSION) {
    throw new ConnectedAppRequestError({ kind: "needs_setup", reason: "addon_outdated" })
  }
  if (permission.requireApikey === true && !connection.key) {
    throw new ConnectedAppRequestError({ kind: "needs_setup", reason: "bad_key" })
  }
  await invokeAnki(deps, connection, "version")
}

export async function listAnkiDecks(deps: ConnectedAppRequestDeps, connection: AnkiConnection) {
  return asStringList(await invokeAnki(deps, connection, "deckNames"))
}

export async function listAnkiModels(deps: ConnectedAppRequestDeps, connection: AnkiConnection) {
  return asStringList(await invokeAnki(deps, connection, "modelNames"))
}

export async function listAnkiModelFields(
  deps: ConnectedAppRequestDeps,
  connection: AnkiConnection,
  modelName: string,
) {
  return asStringList(await invokeAnki(deps, connection, "modelFieldNames", { modelName }))
}

/**
 * Anki makes no note whose first field is empty. When nothing is mapped into
 * the note type's first field, every note would be refused: said as a setting
 * to change, before anything is sent.
 */
function throwIfFirstFieldUnmapped(modelFields: readonly string[], payload: AnkiSavePayload) {
  const firstField = modelFields[0]
  if (firstField !== undefined && !payload.requiredFields.includes(firstField)) {
    throw new ConnectedAppRequestError({
      kind: "needs_setup",
      reason: "first_field_unmapped",
      modelName: payload.modelName,
      fieldName: firstField,
    })
  }
}

/** The fields of a note type that exists, once it is known to have every field the notes fill. */
async function readModelFields(
  deps: ConnectedAppRequestDeps,
  connection: AnkiConnection,
  payload: AnkiSavePayload,
): Promise<string[]> {
  const modelFields = await listAnkiModelFields(deps, connection, payload.modelName)
  const missing = payload.requiredFields.find((field) => !modelFields.includes(field))
  if (missing !== undefined) {
    throw new ConnectedAppRequestError({
      kind: "needs_setup",
      reason: "model_field_missing",
      modelName: payload.modelName,
      fieldName: missing,
    })
  }
  throwIfFirstFieldUnmapped(modelFields, payload)
  return modelFields
}

/** Why one note didn't go in. Anki checks the first field: an empty one is named, for the reader to fill. */
function noteError(error: unknown, modelFields: readonly string[]): ConnectedAppError {
  if (!(error instanceof ConnectedAppRequestError)) {
    return {
      kind: "unavailable",
      reason: "unknown",
      message: error instanceof Error ? error.message : String(error),
    }
  }
  return error.error.reason === "empty_field"
    ? { ...error.error, fieldName: modelFields[0] }
    : error.error
}

/**
 * Adds the notes. The deck, and the note type Read Frog makes, are made
 * here when Anki lacks them, so turning Anki on for an action never needs
 * Anki running. A note type that exists is never changed: one that lacks a
 * field the notes fill fails the save instead (AnkiConnect would drop that
 * field's value without a word).
 *
 * Notes go in one at a time. One that Anki refuses doesn't stop the others;
 * a failure of Anki itself (closed, busy) stops the rest, which would fail
 * the same way. Either way the result says which notes didn't go in, unless
 * none did: then the save fails.
 */
export async function saveAnkiNotes(
  deps: ConnectedAppRequestDeps,
  connection: AnkiConnection,
  payload: AnkiSavePayload,
): Promise<ConnectedAppSaveSuccess> {
  const decks = await listAnkiDecks(deps, connection)
  if (!decks.includes(payload.deckName)) {
    await invokeAnki(deps, connection, "createDeck", { deck: payload.deckName })
  }

  let modelFields: string[]
  let createdModelName: string | undefined
  const models = await listAnkiModels(deps, connection)
  if (models.includes(payload.modelName)) {
    modelFields = await readModelFields(deps, connection, payload)
  } else if (payload.createModelFields) {
    throwIfFirstFieldUnmapped(payload.createModelFields, payload)
    try {
      await invokeAnki(deps, connection, "createModel", {
        modelName: payload.modelName,
        inOrderFields: payload.createModelFields,
        ...buildDefaultAnkiCardTemplate(payload.createModelFields),
      })
      modelFields = payload.createModelFields
      createdModelName = payload.modelName
    } catch (error) {
      // Made since the list was read: by another save that ran at the same
      // time, as when the note suggestion card and the popover both saved.
      if (!(error instanceof ConnectedAppRequestError && MODEL_EXISTS_RE.test(error.message))) {
        throw error
      }
      modelFields = await readModelFields(deps, connection, payload)
    }
  } else {
    throw new ConnectedAppRequestError({
      kind: "needs_setup",
      reason: "model_missing",
      modelName: payload.modelName,
    })
  }

  let saved = 0
  let duplicates = 0
  const notSavedIndexes: number[] = []
  let notSavedError: ConnectedAppError | undefined
  for (const [index, note] of payload.notes.entries()) {
    try {
      await invokeAnki(deps, connection, "addNote", {
        note: {
          deckName: payload.deckName,
          modelName: payload.modelName,
          fields: note.fields,
          options: { allowDuplicate: false, duplicateScope: "deck" },
        },
      })
      saved++
    } catch (error) {
      if (error instanceof ConnectedAppRequestError && DUPLICATE_RE.test(error.message)) {
        duplicates++
        continue
      }
      const failure = noteError(error, modelFields)
      if (failure.kind === "rejected") {
        notSavedError ??= failure
        notSavedIndexes.push(index)
        continue
      }
      // Anki itself: the notes left would fail the same way, and what the
      // reader can do about it (Retry, the settings) is what to say.
      notSavedError = failure
      for (let rest = index; rest < payload.notes.length; rest++) notSavedIndexes.push(rest)
      break
    }
  }

  const success = {
    ok: true as const,
    saved,
    duplicates,
    ...(createdModelName && { createdModelName }),
  }
  if (!notSavedError) return success
  if (saved === 0 && duplicates === 0) throw new ConnectedAppRequestError(notSavedError)
  return { ...success, notSaved: { noteIndexes: notSavedIndexes, error: notSavedError } }
}
