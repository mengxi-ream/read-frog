import type { ConnectedAppsConfig } from "@/types/config/connected-apps"
import type { MaimemoAccess } from "@/utils/connected-apps/maimemo/client"
import type {
  ConnectedAppDisconnectResult,
  ConnectedAppError,
  ConnectedAppProbeRequest,
  ConnectedAppProbeResult,
  ConnectedAppQueryRequest,
  ConnectedAppQueryResult,
  ConnectedAppRequestDeps,
  ConnectedAppSavePayload,
  ConnectedAppSaveResult,
  MaimemoNotepadCreateResult,
  MaimemoNotepadsResult,
} from "@/utils/connected-apps/types"
import { ORPCError } from "@orpc/client"
import { getLocalConfig } from "@/utils/config/storage"
import {
  ANKI_SAVE_REQUEST_TIMEOUT_MS,
  listAnkiDecks,
  listAnkiModelFields,
  listAnkiModels,
  probeAnki,
  saveAnkiNotes,
} from "@/utils/connected-apps/anki/client"
import {
  createMaimemoNotepad,
  listMaimemoNotepads,
  saveMaimemoWords,
} from "@/utils/connected-apps/maimemo/client"
import { MAIMEMO_CONTENT_SCOPE } from "@/utils/connected-apps/maimemo/connection"
import { ConnectedAppRequestError } from "@/utils/connected-apps/types"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"

// Every call to Anki or Maimemo is made here. From a content script it would
// be the page's request, which the page's CORS and Chrome's Local Network
// Access would stop; the background's host permissions cover any address,
// 127.0.0.1 on any port included. Maimemo's open API also refuses (403) a
// request whose Origin is neither Read Frog's website nor an extension's: it
// has let every `*extension://` origin in for our app since 2026-12-18.
//
// A save that fails is not kept to try later: it fails now, and what asked for
// it keeps the result, to try again or save elsewhere.

const log = createLogger("connected-apps")

const deps: ConnectedAppRequestDeps = { fetch: (...args) => globalThis.fetch(...args) }
const ankiSaveDeps: ConnectedAppRequestDeps = { ...deps, timeoutMs: ANKI_SAVE_REQUEST_TIMEOUT_MS }

// Maimemo refuses calls past its limits (client.ts) for the rest of the
// window, so a save that would cross one is not started: the reader hears now
// that it must wait, instead of after a lookup that used up three more calls.
// Counted here, where every call goes out, for all tabs together. The count is
// lost when the worker stops; Maimemo's own 429 says the same thing then.
const MAIMEMO_CALL_LIMITS = [
  { windowMs: 10_000, calls: 20 },
  { windowMs: 60_000, calls: 40 },
]
// The word lookup, the notepad's read and its write.
const MAIMEMO_CALLS_PER_SAVE = 3
let maimemoCallTimes: number[] = []

const maimemoDeps: ConnectedAppRequestDeps = {
  fetch: (...args) => {
    maimemoCallTimes.push(Date.now())
    return globalThis.fetch(...args)
  },
}

function hasMaimemoRoomFor(calls: number): boolean {
  const now = Date.now()
  maimemoCallTimes = maimemoCallTimes.filter((time) => now - time < 60_000)
  return MAIMEMO_CALL_LIMITS.every(
    (limit) =>
      maimemoCallTimes.filter((time) => now - time < limit.windowMs).length + calls <= limit.calls,
  )
}

/** Forgets the calls counted against Maimemo's limits, for tests. */
export function resetMaimemoCallCount() {
  maimemoCallTimes = []
}

// A notepad's update writes its whole content, so two saves to one notepad
// at once would lose a word: they go one after the other, by notepad id.
const maimemoNotepadQueues = new Map<string, Promise<unknown>>()

function inNotepadQueue<T>(notepadId: string, run: () => Promise<T>): Promise<T> {
  const previous = maimemoNotepadQueues.get(notepadId) ?? Promise.resolve()
  const next = previous.then(run, run)
  const settled = next.catch(() => {})
  maimemoNotepadQueues.set(notepadId, settled)
  void settled.then(() => {
    if (maimemoNotepadQueues.get(notepadId) === settled) maimemoNotepadQueues.delete(notepadId)
  })
  return next
}

async function readConnectedApps(): Promise<ConnectedAppsConfig> {
  return (await getLocalConfig())?.connectedApps ?? DEFAULT_CONFIG.connectedApps
}

const NOT_CONNECTED: ConnectedAppError = { kind: "needs_setup", reason: "not_connected" }

function toError(error: unknown): ConnectedAppError {
  if (error instanceof ConnectedAppRequestError) return error.error
  return {
    kind: "unavailable",
    reason: "unknown",
    message: error instanceof Error ? error.message : String(error),
  }
}

// Maimemo's access token comes from the reader's Read Frog account, which
// keeps the connection. It is held here in memory only, until a minute before
// it expires; nothing about the connection is stored.
const MAIMEMO_TOKEN_MARGIN_MS = 60_000
let maimemoToken: { value: string; goodUntil: number } | null = null
let maimemoTokenRequest: Promise<string> | null = null
// Counts the times the token was forgotten (the reader signed out, switched
// accounts or disconnected), so an answer still on its way is not kept.
let maimemoTokenGeneration = 0

/** What the account's answer means for a save. */
function maimemoAccountError(error: unknown): ConnectedAppError {
  if (error instanceof ORPCError) {
    // Signed out, or no connection Maimemo still accepts: connect (again).
    if (error.code === "MAIMEMO_NOT_CONNECTED" || error.code === "UNAUTHORIZED") {
      return NOT_CONNECTED
    }
    if (error.code === "MAIMEMO_UNAVAILABLE") {
      return { kind: "unavailable", reason: "http_error", message: error.code }
    }
  }
  return toError(error)
}

async function requestMaimemoToken(rejected?: string): Promise<string> {
  const generation = maimemoTokenGeneration
  try {
    const answer = await backgroundOrpcClient.maimemoConnection.accessToken(
      rejected === undefined ? {} : { rejectedAccessToken: rejected },
    )
    if (!answer.scopes.includes(MAIMEMO_CONTENT_SCOPE)) {
      throw new ConnectedAppRequestError(NOT_CONNECTED)
    }
    if (generation === maimemoTokenGeneration) {
      maimemoToken = {
        value: answer.accessToken,
        goodUntil: answer.expiresAt.getTime() - MAIMEMO_TOKEN_MARGIN_MS,
      }
    }
    return answer.accessToken
  } catch (error) {
    if (generation === maimemoTokenGeneration) maimemoToken = null
    throw new ConnectedAppRequestError(maimemoAccountError(error))
  }
}

function heldMaimemoToken(): string | null {
  return maimemoToken && Date.now() < maimemoToken.goodUntil ? maimemoToken.value : null
}

/**
 * The token for one save or lookup, which all its calls send: the held one or
 * a new one, and one renewal if Maimemo refuses it. Calls that go out together
 * and are refused together share that renewal.
 */
function maimemoAccess(): MaimemoAccess {
  let current: Promise<string> | null = null
  let renewal: { rejected: string; token: Promise<string> } | null = null
  return {
    token: () => {
      current ??= (() => {
        const held = heldMaimemoToken()
        if (held) return Promise.resolve(held)
        if (!maimemoTokenRequest) {
          const request = requestMaimemoToken().finally(() => {
            if (maimemoTokenRequest === request) maimemoTokenRequest = null
          })
          maimemoTokenRequest = request
        }
        return maimemoTokenRequest
      })()
      return current
    },
    renew: (rejected) => {
      if (renewal) {
        // Refused with the renewed token too: Maimemo no longer takes the connection.
        if (renewal.rejected !== rejected) {
          return Promise.reject(new ConnectedAppRequestError(NOT_CONNECTED))
        }
        return renewal.token
      }
      // Another save may have renewed it already.
      const held = heldMaimemoToken()
      current = held && held !== rejected ? Promise.resolve(held) : requestMaimemoToken(rejected)
      renewal = { rejected, token: current }
      return current
    },
  }
}

/** Forgets the token held for Maimemo, as when the reader disconnects it or signs out. */
export function forgetMaimemoToken() {
  maimemoTokenGeneration += 1
  maimemoToken = null
  maimemoTokenRequest = null
}

/** A Maimemo call's error: one that says to connect again also drops the token Maimemo refused. */
function maimemoCallError(error: unknown): ConnectedAppError {
  const failure = toError(error)
  if (failure.reason === "not_connected") maimemoToken = null
  return failure
}

export async function saveToConnectedApp(
  payload: ConnectedAppSavePayload,
): Promise<ConnectedAppSaveResult> {
  const apps = await readConnectedApps()
  try {
    if (payload.app === "anki") {
      if (!apps.anki.connected) return { ok: false, error: NOT_CONNECTED }
      return await saveAnkiNotes(
        ankiSaveDeps,
        { url: apps.anki.url, key: apps.anki.secretKey },
        payload,
      )
    }
    if (payload.words.length === 0) {
      return { ok: false, error: { kind: "rejected", reason: "empty_field" } }
    }
    return await inNotepadQueue(payload.notepadId, async () => {
      // Asked when the save's turn comes: the saves before it have gone out.
      if (!hasMaimemoRoomFor(MAIMEMO_CALLS_PER_SAVE)) {
        throw new ConnectedAppRequestError({ kind: "unavailable", reason: "rate_limited" })
      }
      return await saveMaimemoWords(maimemoDeps, maimemoAccess(), payload, { now: new Date() })
    })
  } catch (error) {
    const failure = payload.app === "maimemo" ? maimemoCallError(error) : toError(error)
    // Not the word or the field: what the reader saved stays out of the log.
    log.warn("Save to connected app failed", {
      app: payload.app,
      kind: failure.kind,
      reason: failure.reason,
      status: failure.status,
      code: failure.code,
    })
    return { ok: false, error: failure }
  }
}

export async function probeConnectedApp(
  request: ConnectedAppProbeRequest,
): Promise<ConnectedAppProbeResult> {
  try {
    await probeAnki(deps, { url: request.url, key: request.secretKey || undefined })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: toError(error) }
  }
}

/**
 * Disconnects Maimemo for the account: Read Frog's authorization is withdrawn
 * and its tokens deleted, for every browser. This one stops using its token
 * at once, whatever the answer.
 */
export async function disconnectMaimemo(): Promise<ConnectedAppDisconnectResult> {
  forgetMaimemoToken()
  try {
    await backgroundOrpcClient.maimemoConnection.disconnect({})
    return { ok: true }
  } catch (error) {
    return { ok: false, error: maimemoAccountError(error) }
  }
}

export async function queryConnectedApp(
  request: ConnectedAppQueryRequest,
): Promise<ConnectedAppQueryResult> {
  const apps = await readConnectedApps()
  const connection = { url: apps.anki.url, key: apps.anki.secretKey }
  try {
    if (request.query === "decks") return { ok: true, names: await listAnkiDecks(deps, connection) }
    if (request.query === "models") {
      return { ok: true, names: await listAnkiModels(deps, connection) }
    }
    return { ok: true, names: await listAnkiModelFields(deps, connection, request.modelName) }
  } catch (error) {
    return { ok: false, error: toError(error) }
  }
}

/** The notepads in the connected Maimemo account. */
export async function listNotepadsInMaimemo(): Promise<MaimemoNotepadsResult> {
  try {
    return { ok: true, notepads: await listMaimemoNotepads(maimemoDeps, maimemoAccess()) }
  } catch (error) {
    return { ok: false, error: maimemoCallError(error) }
  }
}

/** Makes a notepad in the connected Maimemo account, for the options page. */
export async function createNotepadInMaimemo(notepad: {
  title: string
  brief: string
}): Promise<MaimemoNotepadCreateResult> {
  try {
    return {
      ok: true,
      notepad: await createMaimemoNotepad(maimemoDeps, maimemoAccess(), {
        ...notepad,
        now: new Date(),
      }),
    }
  } catch (error) {
    return { ok: false, error: maimemoCallError(error) }
  }
}

export function setupConnectedAppsHandlers() {
  onMessage("saveToConnectedApp", ({ data }) => saveToConnectedApp(data.payload))
  onMessage("probeConnectedApp", ({ data }) => probeConnectedApp(data))
  onMessage("queryConnectedApp", ({ data }) => queryConnectedApp(data.request))
  onMessage("listMaimemoNotepads", () => listNotepadsInMaimemo())
  onMessage("createMaimemoNotepad", ({ data }) => createNotepadInMaimemo(data.notepad))
  onMessage("disconnectMaimemo", () => disconnectMaimemo())
}
