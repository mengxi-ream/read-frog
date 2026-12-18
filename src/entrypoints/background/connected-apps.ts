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
} from "@/utils/connected-apps/types"
import { ORPCError } from "@orpc/client"
import { browser } from "#imports"
import { getLocalConfig } from "@/utils/config/storage"
import {
  ANKI_SAVE_REQUEST_TIMEOUT_MS,
  listAnkiDecks,
  listAnkiModelFields,
  listAnkiModels,
  probeAnki,
  saveAnkiNotes,
} from "@/utils/connected-apps/anki/client"
import { listMaimemoNotepadTitles, saveMaimemoWords } from "@/utils/connected-apps/maimemo/client"
import { MAIMEMO_CONTENT_SCOPE } from "@/utils/connected-apps/maimemo/connection"
import {
  MAIMEMO_ORIGIN_RULE_ID,
  maimemoOriginRule,
} from "@/utils/connected-apps/maimemo/origin-rule"
import { ConnectedAppRequestError } from "@/utils/connected-apps/types"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"

// Every call to Anki or Maimemo is made here. From a content script it would
// be the page's request, which the page's CORS and Chrome's Local Network
// Access would stop; the background's host permissions cover any address,
// 127.0.0.1 on any port included.
//
// A save that fails is not kept to try later: it fails now, and the popover
// keeps the result for the reader to try again or save elsewhere.

const log = createLogger("connected-apps")

const deps: ConnectedAppRequestDeps = { fetch: (...args) => globalThis.fetch(...args) }
const ankiSaveDeps: ConnectedAppRequestDeps = { ...deps, timeoutMs: ANKI_SAVE_REQUEST_TIMEOUT_MS }

// Set before the first call to Maimemo in each service worker: a session rule
// outlives the worker, but not a browser restart or an update. A rule that
// can't be set doesn't hold the call back; Maimemo then refuses it as
// forbidden, which the reader is told.
let maimemoOriginRuleSet: Promise<void> | null = null

function setMaimemoOriginRule(): Promise<void> {
  // Safari's build has no permission for it (see origin-rule.ts).
  const dnr = browser.declarativeNetRequest
  if (!dnr) return Promise.resolve()
  maimemoOriginRuleSet ??= Promise.resolve()
    .then(() =>
      dnr.updateSessionRules({
        removeRuleIds: [MAIMEMO_ORIGIN_RULE_ID],
        addRules: [maimemoOriginRule(new URL(browser.runtime.getURL("/")).host)],
      }),
    )
    .catch((error: unknown) => {
      maimemoOriginRuleSet = null
      log.warn("Maimemo's origin rule was not set", {
        message: error instanceof Error ? error.message : String(error),
      })
    })
  return maimemoOriginRuleSet
}

const maimemoDeps: ConnectedAppRequestDeps = {
  fetch: async (...args) => {
    await setMaimemoOriginRule()
    return globalThis.fetch(...args)
  },
}

// Notepad ids by title, for as long as the service worker lives.
const maimemoNotepadIds = new Map<string, string>()
// A notepad's update writes its whole content, so two saves to one notepad
// at once would lose a word: they go one after the other.
const maimemoNotepadQueues = new Map<string, Promise<unknown>>()

function inNotepadQueue<T>(title: string, run: () => Promise<T>): Promise<T> {
  const previous = maimemoNotepadQueues.get(title) ?? Promise.resolve()
  const next = previous.then(run, run)
  const settled = next.catch(() => {})
  maimemoNotepadQueues.set(title, settled)
  void settled.then(() => {
    if (maimemoNotepadQueues.get(title) === settled) maimemoNotepadQueues.delete(title)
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
 * a new one, and one renewal if Maimemo refuses it.
 */
function maimemoAccess(): MaimemoAccess {
  let current: Promise<string> | null = null
  let renewed = false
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
      if (renewed) return Promise.reject(new ConnectedAppRequestError(NOT_CONNECTED))
      renewed = true
      // Another save may have renewed it already.
      const held = heldMaimemoToken()
      current = held && held !== rejected ? Promise.resolve(held) : requestMaimemoToken(rejected)
      return current
    },
  }
}

/** Forgets the token held for Maimemo, as when the reader disconnects it or signs out. */
export function forgetMaimemoToken() {
  maimemoTokenGeneration += 1
  maimemoToken = null
  maimemoTokenRequest = null
  maimemoNotepadIds.clear()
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
    return await inNotepadQueue(payload.notepadTitle, () =>
      saveMaimemoWords(maimemoDeps, maimemoAccess(), payload, {
        notepadIds: maimemoNotepadIds,
        now: new Date(),
      }),
    )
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
  try {
    if (request.app === "anki") {
      const connection = { url: apps.anki.url, key: apps.anki.secretKey }
      if (request.query === "decks")
        return { ok: true, names: await listAnkiDecks(deps, connection) }
      if (request.query === "models") {
        return { ok: true, names: await listAnkiModels(deps, connection) }
      }
      return {
        ok: true,
        names: await listAnkiModelFields(deps, connection, request.modelName),
      }
    }
    return { ok: true, names: await listMaimemoNotepadTitles(maimemoDeps, maimemoAccess()) }
  } catch (error) {
    return {
      ok: false,
      error: request.app === "maimemo" ? maimemoCallError(error) : toError(error),
    }
  }
}

export function setupConnectedAppsHandlers() {
  onMessage("saveToConnectedApp", ({ data }) => saveToConnectedApp(data.payload))
  onMessage("probeConnectedApp", ({ data }) => probeConnectedApp(data))
  onMessage("queryConnectedApp", ({ data }) => queryConnectedApp(data.request))
  onMessage("disconnectMaimemo", () => disconnectMaimemo())
}
