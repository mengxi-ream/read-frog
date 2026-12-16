import type {
  AnkiSavePayload,
  ConnectedAppError,
  ConnectedAppRequestDeps,
  ConnectedAppSaveSuccess,
} from "../types"
import { isRecord, readJson, requestConnectedApp } from "../request"
import { ConnectedAppRequestError } from "../types"
import { buildDefaultAnkiCardTemplate } from "./note-type"

// AnkiConnect's legacy API: one POST per action to the add-on's address. Not
// its newer `/api/v1`: many readers run older versions of the add-on, which
// only have this one. AnkiConnect's default `webCorsOriginList` lets every
// extension origin in without asking (checked 2026-12-14).

const ANKI_CONNECT_VERSION = 6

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

function classifyAnkiError(message: string): ConnectedAppError {
  if (BAD_KEY_RE.test(message)) return { kind: "needs_setup", reason: "bad_key", message }
  if (MODEL_MISSING_RE.test(message)) {
    return { kind: "needs_setup", reason: "model_missing", message }
  }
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
 * check behind "Connect". `requestPermission` takes no key, so `version`
 * (which does) checks the key.
 */
export async function probeAnki(
  deps: ConnectedAppRequestDeps,
  connection: AnkiConnection,
): Promise<void> {
  const permission = await invokeAnki(deps, { url: connection.url }, "requestPermission")
  if (!isRecord(permission) || permission.permission !== "granted") {
    throw new ConnectedAppRequestError({ kind: "needs_setup", reason: "permission_denied" })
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

/**
 * Adds the notes. The deck, and the note type Read Frog makes, are made
 * here when Anki lacks them, so turning Anki on for an action never needs
 * Anki running. A note type that exists is never changed: one that lacks a
 * field the notes fill fails the save instead (AnkiConnect would drop that
 * field's value without a word).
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
    modelFields = await listAnkiModelFields(deps, connection, payload.modelName)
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
  } else if (payload.createModelFields) {
    modelFields = payload.createModelFields
    throwIfFirstFieldUnmapped(modelFields, payload)
    await invokeAnki(deps, connection, "createModel", {
      modelName: payload.modelName,
      inOrderFields: modelFields,
      ...buildDefaultAnkiCardTemplate(modelFields),
    })
    createdModelName = payload.modelName
  } else {
    throw new ConnectedAppRequestError({
      kind: "needs_setup",
      reason: "model_missing",
      modelName: payload.modelName,
    })
  }

  let saved = 0
  let duplicates = 0
  for (const note of payload.notes) {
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
      // Anki checks the first field: name it, for the reader to fill.
      if (error instanceof ConnectedAppRequestError && error.error.reason === "empty_field") {
        throw new ConnectedAppRequestError({ ...error.error, fieldName: modelFields[0] })
      }
      throw error
    }
  }
  return { ok: true, saved, duplicates, ...(createdModelName && { createdModelName }) }
}
