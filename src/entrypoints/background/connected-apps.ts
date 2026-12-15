import type { ConnectedAppsConfig } from "@/types/config/connected-apps"
import type {
  ConnectedAppError,
  ConnectedAppProbeRequest,
  ConnectedAppProbeResult,
  ConnectedAppQueryRequest,
  ConnectedAppQueryResult,
  ConnectedAppRequestDeps,
  ConnectedAppSavePayload,
  ConnectedAppSaveResult,
} from "@/utils/connected-apps/types"
import { getLocalConfig } from "@/utils/config/storage"
import {
  listAnkiDecks,
  listAnkiModelFields,
  listAnkiModels,
  probeAnki,
  saveAnkiNotes,
} from "@/utils/connected-apps/anki/client"
import {
  listMaimemoNotepadTitles,
  probeMaimemo,
  saveMaimemoWords,
} from "@/utils/connected-apps/maimemo/client"
import { ConnectedAppRequestError } from "@/utils/connected-apps/types"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"

// Every call to Anki or Maimemo is made here. From a content script it would
// be the page's request, which the page's CORS and Chrome's Local Network
// Access would stop; the background's host permissions cover any address,
// 127.0.0.1 on any port included.
//
// Nothing is queued or retried: a save that fails, fails now, and the
// popover keeps the result for the reader to try again or save elsewhere.

const log = createLogger("connected-apps")

const deps: ConnectedAppRequestDeps = { fetch: (...args) => globalThis.fetch(...args) }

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

export async function saveToConnectedApp(
  payload: ConnectedAppSavePayload,
): Promise<ConnectedAppSaveResult> {
  const apps = await readConnectedApps()
  try {
    if (payload.app === "anki") {
      if (!apps.anki.connected) return { ok: false, error: NOT_CONNECTED }
      return await saveAnkiNotes(deps, { url: apps.anki.url, key: apps.anki.secretKey }, payload)
    }
    const token = apps.maimemo.token?.trim()
    if (!token) return { ok: false, error: NOT_CONNECTED }
    if (payload.words.length === 0) {
      return { ok: false, error: { kind: "rejected", reason: "empty_field" } }
    }
    return await inNotepadQueue(payload.notepadTitle, () =>
      saveMaimemoWords(deps, token, payload, { notepadIds: maimemoNotepadIds, now: new Date() }),
    )
  } catch (error) {
    const failure = toError(error)
    // Not the word or the field: what the reader saved stays out of the log.
    log.warn("Save to connected app failed", {
      app: payload.app,
      kind: failure.kind,
      reason: failure.reason,
    })
    return { ok: false, error: failure }
  }
}

export async function probeConnectedApp(
  request: ConnectedAppProbeRequest,
): Promise<ConnectedAppProbeResult> {
  try {
    if (request.app === "anki") {
      await probeAnki(deps, { url: request.url, key: request.secretKey || undefined })
    } else {
      await probeMaimemo(deps, request.token.trim())
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: toError(error) }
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
    const token = apps.maimemo.token?.trim()
    if (!token) return { ok: false, error: NOT_CONNECTED }
    return { ok: true, names: await listMaimemoNotepadTitles(deps, token) }
  } catch (error) {
    return { ok: false, error: toError(error) }
  }
}

export function setupConnectedAppsHandlers() {
  onMessage("saveToConnectedApp", ({ data }) => saveToConnectedApp(data))
  onMessage("probeConnectedApp", ({ data }) => probeConnectedApp(data))
  onMessage("queryConnectedApp", ({ data }) => queryConnectedApp(data))
}
