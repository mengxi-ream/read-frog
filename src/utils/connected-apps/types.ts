import type { ConnectedAppId } from "@/types/config/connected-apps"

/**
 * Why a call to a connected app failed, sorted by what the reader can do:
 * - `unavailable`: try again later (the app is not running or busy, the
 *   network or the app's rate limit got in the way).
 * - `needs_setup`: change a setting first (a key, a note type, the add-on's
 *   version), or connect the app (again).
 * - `rejected`: the app refused this note (an unknown word, an empty field).
 */
export type ConnectedAppErrorKind = "unavailable" | "needs_setup" | "rejected"

export type ConnectedAppErrorReason =
  | "not_connected"
  | "not_running"
  | "timeout"
  // AnkiConnect held the request behind work on the collection, such as a
  // sync, and gave up.
  | "busy"
  // Anki is open with no collection: on the profile picker, switching
  // profiles, or in a full sync.
  | "collection_unavailable"
  | "rate_limited"
  | "http_error"
  | "bad_key"
  | "permission_denied"
  // Not an http(s) address.
  | "bad_url"
  // An AnkiConnect too old for the actions used here.
  | "addon_outdated"
  | "model_missing"
  | "model_field_missing"
  | "first_field_unmapped"
  | "empty_field"
  | "unknown_word"
  | "unknown"

export interface ConnectedAppError {
  kind: ConnectedAppErrorKind
  reason: ConnectedAppErrorReason
  /** The note type a `model_missing` or `model_field_missing` error is about. */
  modelName?: string
  /** The field a `model_field_missing`, `first_field_unmapped` or `empty_field` error is about. */
  fieldName?: string
  /** The word an `unknown_word` error is about. */
  word?: string
  /** What the app said, when it said something. */
  message?: string
  /** The HTTP status of an app's answer that was an error. */
  status?: number
  /** The app's own code for the error, such as Maimemo's `common_permission_denied`. */
  code?: string
}

/** Thrown by the adapters; the background turns it into a result value. */
export class ConnectedAppRequestError extends Error {
  readonly error: ConnectedAppError

  constructor(error: ConnectedAppError) {
    super(error.message ?? `${error.kind}: ${error.reason}`)
    this.name = "ConnectedAppRequestError"
    this.error = error
  }
}

/** What an adapter needs from its host: a `fetch`, and optionally a signal that cancels it. */
export interface ConnectedAppRequestDeps {
  fetch: typeof fetch
  signal?: AbortSignal
  /** Per request. */
  timeoutMs?: number
}

export const CONNECTED_APP_REQUEST_TIMEOUT_MS = 10_000

export interface AnkiNotePayload {
  /** Anki field name to its HTML. */
  fields: Record<string, string>
}

export interface AnkiSavePayload {
  app: "anki"
  deckName: string
  modelName: string
  /** Set when Read Frog makes the note type if Anki lacks it: its fields, in order. */
  createModelFields?: string[]
  /** Every field the notes fill: a note type that exists must have them all. */
  requiredFields: string[]
  notes: AnkiNotePayload[]
}

export interface MaimemoSavePayload {
  app: "maimemo"
  notepadTitle: string
  /** The description a notepad Read Frog makes starts with, in the reader's language. */
  notepadBrief: string
  words: string[]
}

export type ConnectedAppSavePayload = AnkiSavePayload | MaimemoSavePayload

export interface ConnectedAppSaveSuccess {
  ok: true
  /** Notes (or words) the app took. */
  saved: number
  /** Notes (or words) the app already had, which it kept as they were. */
  duplicates: number
  /** The note type this save made in Anki, on the first save that needed it. */
  createdModelName?: string
  /**
   * Notes the app didn't take, though it took or already had others: their
   * indexes in the payload, and why. That is the app's own failure when there
   * was one, which stopped the rest, else the first note it refused. Only
   * Anki saves note by note. A save that took none fails instead.
   */
  notSaved?: { noteIndexes: number[]; error: ConnectedAppError }
}

export type ConnectedAppSaveResult =
  | ConnectedAppSaveSuccess
  | { ok: false; error: ConnectedAppError }

/** The check behind Anki's "Connect". Maimemo is connected on the website instead. */
export interface ConnectedAppProbeRequest {
  app: "anki"
  url: string
  secretKey?: string
}

export type ConnectedAppProbeResult = { ok: true } | { ok: false; error: ConnectedAppError }

export type ConnectedAppDisconnectResult = { ok: true } | { ok: false; error: ConnectedAppError }

export type ConnectedAppQueryRequest =
  | { app: "anki"; query: "decks" }
  | { app: "anki"; query: "models" }
  | { app: "anki"; query: "modelFields"; modelName: string }
  | { app: "maimemo"; query: "notepads" }

/** Names, for the options page's pickers: decks, note types, a note type's fields, or notepad titles. */
export type ConnectedAppQueryResult =
  | { ok: true; names: string[] }
  | { ok: false; error: ConnectedAppError }

export type { ConnectedAppId }
