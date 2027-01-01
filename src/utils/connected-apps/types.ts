import type { ConnectedAppId } from "@/types/config/connected-apps"

/**
 * Why a call to a connected app failed, sorted by what the reader can do:
 * - `unavailable`: try again later (the app is not running or busy, the
 *   network or the app's rate limit got in the way).
 * - `needs_setup`: change a setting first (a key, a note type, the add-on's
 *   version), or connect the app (again).
 * - `rejected`: the app refused what was asked, and asking the same way again
 *   won't help: a note it won't take (an unknown word, an empty field) or a
 *   request it doesn't allow (Maimemo's 403, no more notepads).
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
  // The action's Maimemo notepad can't be used: deleted, or not in the
  // Maimemo account connected now. Saving there waits for another pick.
  | "notepad_missing"
  // Maimemo makes no more notepads for the account (`notepad_invalid_notepad_count`).
  | "notepad_limit"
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
  /** The notepad a `notepad_missing` error is about, by the title it had when last seen. */
  notepadTitle?: string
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
  notepadId: string
  words: string[]
}

/** A notepad in the connected Maimemo account, for the options page's picker. */
export interface MaimemoNotepadOption {
  id: string
  title: string
  /** When it was made, as Maimemo gives it (ISO 8601): tells notepads of one title apart. */
  createdAt: string | null
}

export type MaimemoNotepadsResult =
  | { ok: true; notepads: MaimemoNotepadOption[] }
  | { ok: false; error: ConnectedAppError }

export type MaimemoNotepadCreateResult =
  | { ok: true; notepad: MaimemoNotepadOption }
  | { ok: false; error: ConnectedAppError }

export type ConnectedAppSavePayload = AnkiSavePayload | MaimemoSavePayload

export interface ConnectedAppSaveSuccess {
  ok: true
  /** Notes (or words) the app took. */
  saved: number
  /** Notes (or words) the app already had, which it kept as they were. */
  duplicates: number
  /** The note type this save made in Anki, on the first save that needed it. */
  createdModelName?: string
  /** The Maimemo notepad's title as the save found it, which a rename in Maimemo changes. */
  notepadTitle?: string
  /**
   * Notes (or words) the app didn't take, though it took or already had
   * others: their indexes in the payload, and why. That is the app's own
   * failure when there was one, which stopped the rest, else the first one it
   * refused: Anki saves note by note, and Maimemo leaves out the words its
   * dictionary lacks. A save that neither took nor already had any fails
   * instead.
   */
  notSaved?: {
    noteIndexes: number[]
    /** From an app that saves words: the ones it didn't take, each once, in the order sent. */
    words?: string[]
    error: ConnectedAppError
  }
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

/** Names, for the options page's pickers: decks, note types, or a note type's fields. */
export type ConnectedAppQueryResult =
  | { ok: true; names: string[] }
  | { ok: false; error: ConnectedAppError }

export type { ConnectedAppId }
