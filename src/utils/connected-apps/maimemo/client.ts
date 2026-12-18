import type {
  ConnectedAppError,
  ConnectedAppRequestDeps,
  ConnectedAppSaveSuccess,
  MaimemoSavePayload,
} from "../types"
import { isRecord, readJson, requestConnectedApp } from "../request"
import { ConnectedAppRequestError } from "../types"
import {
  appendWordsToNotepadContent,
  createNotepadContent,
  formatNotepadChapterDate,
} from "./notepad"

// Maimemo's open API (https://open.maimemo.com, spec checked 2026-12-14). A
// constant, so the reader's access token is only ever sent here. Rate limits:
// 20 requests per 10 s, 40 per 60 s, 2000 per 5 h.
export const MAIMEMO_API_BASE = "https://open.maimemo.com/open/api/v1"

/**
 * Where a call gets its bearer token: the reader's Read Frog account hands out
 * short-lived ones (the background asks for them, see
 * entrypoints/background/connected-apps.ts).
 */
export interface MaimemoAccess {
  token: () => Promise<string>
  /**
   * A token in place of `rejected`, which Maimemo just refused (HTTP 401): the
   * account renews it, or throws `not_connected` when Maimemo no longer
   * accepts the connection.
   */
  renew: (rejected: string) => Promise<string>
}

// Maimemo refuses a bigger page (400 `common_invalid_param`, "property 'limit'
// must be <= 10", 2026-12-18), though its spec gives no maximum.
const NOTEPAD_PAGE_SIZE = 10
// A notepad Read Frog makes is not public: one marked PUBLISHED may be.
const NEW_NOTEPAD_STATUS = "UNPUBLISHED"

/** One line of Maimemo's reading of a notepad's content: a chapter or a word. */
export interface MaimemoNotepadItem {
  type: string
  chapter?: string
  word?: string
}

export interface MaimemoNotepad {
  id: string
  status: string
  content: string
  title: string
  brief: string
  tags: string[]
  list: MaimemoNotepadItem[]
}

interface BriefNotepad {
  id: string
  title: string
  status: string
}

const NOT_CONNECTED: ConnectedAppError = { kind: "needs_setup", reason: "not_connected" }

/** An error answer's status, with Maimemo's code for the error and its words when it gave them. */
function answerDetails(
  status: number,
  body: unknown,
): Pick<ConnectedAppError, "status" | "code" | "message"> {
  if (!isRecord(body) || !Array.isArray(body.errors)) return { status }
  const [first] = body.errors as unknown[]
  if (!isRecord(first)) return { status }
  const text = (value: unknown) => (typeof value === "string" ? value : "")
  const code = text(first.code)
  const message = [code, text(first.msg), text(first.info)].filter(Boolean).join(": ")
  return { status, ...(code && { code }), ...(message && { message }) }
}

function statusError(status: number, body: unknown): ConnectedAppError {
  const details = answerDetails(status, body)
  // Refused even after a renewal: only connecting again helps.
  if (status === 401) return { ...NOT_CONNECTED, ...details }
  // Not allowed, whatever the token: connecting again wouldn't help, so the
  // reader is told what Maimemo said.
  if (status === 403) return { kind: "rejected", reason: "permission_denied", ...details }
  if (status === 429) return { kind: "unavailable", reason: "rate_limited", ...details }
  if (status >= 500) return { kind: "unavailable", reason: "http_error", ...details }
  return { kind: "rejected", reason: "unknown", ...details }
}

function isUnauthorized(status: number, body: unknown): boolean {
  if (status === 401) return true
  return (
    isRecord(body) &&
    body.success === false &&
    answerDetails(status, body).code === "common_unauthorized"
  )
}

/**
 * One call. Maimemo wraps answers as `{ success, data, errors }` (a failure
 * reads `{"errors":[{"code":"common_unauthorized",…}],"success":false}`);
 * an answer without `data` is taken as the data itself. A token Maimemo
 * refuses is renewed and the call sent again, once.
 */
async function requestMaimemo(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<{ status: number; data: unknown }> {
  let token = await access.token()
  let renewed = false
  for (;;) {
    const response = await requestConnectedApp(
      deps,
      `${MAIMEMO_API_BASE}${path}`,
      {
        method,
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          ...(body !== undefined && { "Content-Type": "application/json" }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      },
      "http_error",
    )
    const json = await readJson(response)
    if (isUnauthorized(response.status, json)) {
      if (renewed) {
        throw new ConnectedAppRequestError({
          ...NOT_CONNECTED,
          ...answerDetails(response.status, json),
        })
      }
      token = await access.renew(token)
      renewed = true
      continue
    }
    if (!response.ok) {
      return { status: response.status, data: json }
    }
    if (isRecord(json) && json.success === false) {
      throw new ConnectedAppRequestError(statusError(response.status, json))
    }
    return { status: response.status, data: isRecord(json) && "data" in json ? json.data : json }
  }
}

async function callMaimemo(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<Record<string, unknown>> {
  const { status, data } = await requestMaimemo(deps, access, method, path, body)
  if (status < 200 || status >= 300) {
    throw new ConnectedAppRequestError(statusError(status, data))
  }
  return isRecord(data) ? data : {}
}

function toBriefNotepad(value: unknown): BriefNotepad | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.title !== "string") {
    return null
  }
  return {
    id: value.id,
    title: value.title,
    status: typeof value.status === "string" ? value.status : "",
  }
}

const stringField = (record: Record<string, unknown>, key: string): string | undefined =>
  typeof record[key] === "string" ? record[key] : undefined

/**
 * Maimemo answers a list item as `{ type, chapter, word }` (2026-12-18), though
 * its spec puts chapter and word in a `data` object. Both are read.
 */
function toNotepadItem(value: unknown): MaimemoNotepadItem | null {
  if (!isRecord(value) || typeof value.type !== "string") return null
  const nested = isRecord(value.data) ? value.data : {}
  return {
    type: value.type,
    chapter: stringField(value, "chapter") ?? stringField(nested, "chapter"),
    word: stringField(value, "word") ?? stringField(nested, "word"),
  }
}

function toNotepad(value: unknown): MaimemoNotepad | null {
  const brief = toBriefNotepad(value)
  if (!brief || !isRecord(value)) return null
  return {
    ...brief,
    content: typeof value.content === "string" ? value.content : "",
    brief: typeof value.brief === "string" ? value.brief : "",
    tags: Array.isArray(value.tags) ? value.tags.filter((tag) => typeof tag === "string") : [],
    list: Array.isArray(value.list) ? value.list.flatMap((item) => toNotepadItem(item) ?? []) : [],
  }
}

/** Every notepad that is not deleted, page by page, until `stop` says enough. */
async function forEachNotepad(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
  stop: (notepad: BriefNotepad) => boolean,
): Promise<void> {
  for (let offset = 0; ; offset += NOTEPAD_PAGE_SIZE) {
    const data = await callMaimemo(
      deps,
      access,
      "GET",
      `/memo/notepads?limit=${NOTEPAD_PAGE_SIZE}&offset=${offset}`,
    )
    const page = Array.isArray(data.notepads) ? data.notepads : []
    for (const notepad of page.map(toBriefNotepad)) {
      if (notepad && notepad.status !== "DELETED" && stop(notepad)) return
    }
    if (page.length < NOTEPAD_PAGE_SIZE) return
  }
}

export async function listMaimemoNotepadTitles(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
): Promise<string[]> {
  const titles: string[] = []
  await forEachNotepad(deps, access, (notepad) => {
    titles.push(notepad.title)
    return false
  })
  return [...new Set(titles)]
}

async function findNotepadId(deps: ConnectedAppRequestDeps, access: MaimemoAccess, title: string) {
  let id: string | null = null
  await forEachNotepad(deps, access, (notepad) => {
    if (notepad.title !== title) return false
    id = notepad.id
    return true
  })
  return id
}

/**
 * The spellings Maimemo knows for `words`, in order. Its lookup is
 * case-sensitive, so a word capitalized at the start of a sentence is looked
 * up in lowercase too; the exact spelling wins. A word it knows in neither
 * way is rejected.
 */
async function resolveSpellings(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
  words: readonly string[],
): Promise<string[]> {
  const spellings = [...new Set(words.flatMap((word) => [word, word.toLowerCase()]))]
  const data = await callMaimemo(deps, access, "POST", "/memo/vocabulary/query", { spellings })
  const known = new Set(
    (Array.isArray(data.voc) ? data.voc : [])
      .map((voc) => (isRecord(voc) && typeof voc.spelling === "string" ? voc.spelling : null))
      .filter((spelling) => spelling !== null),
  )
  return words.map((word) => {
    const spelling = known.has(word)
      ? word
      : known.has(word.toLowerCase())
        ? word.toLowerCase()
        : null
    if (spelling === null) {
      throw new ConnectedAppRequestError({ kind: "rejected", reason: "unknown_word", word })
    }
    return spelling
  })
}

export interface MaimemoSaveContext {
  /** Notepad ids by title, found earlier. Updated as notepads are found, made, or found gone. */
  notepadIds: Map<string, string>
  /** When the save happens: the day's chapter is the reader's local date. */
  now: Date
}

/**
 * Adds the words to the notepad with the title, made when there is none. A
 * notepad's update takes all its fields, so it is read, changed and written
 * back: the caller runs one save per notepad at a time.
 */
export async function saveMaimemoWords(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
  payload: Pick<MaimemoSavePayload, "notepadTitle" | "notepadBrief" | "words">,
  context: MaimemoSaveContext,
): Promise<ConnectedAppSaveSuccess> {
  const spellings = [...new Set(await resolveSpellings(deps, access, payload.words))]
  const chapter = formatNotepadChapterDate(context.now)
  const title = payload.notepadTitle

  const create = async (): Promise<ConnectedAppSaveSuccess> => {
    const data = await callMaimemo(deps, access, "POST", "/memo/notepads", {
      notepad: {
        status: NEW_NOTEPAD_STATUS,
        content: createNotepadContent(spellings, chapter),
        title,
        brief: payload.notepadBrief,
        tags: [],
      },
    })
    const created = toNotepad(data.notepad)
    if (created) context.notepadIds.set(title, created.id)
    return { ok: true, saved: spellings.length, duplicates: 0 }
  }

  const read = async (id: string): Promise<MaimemoNotepad | null> => {
    const { status, data } = await requestMaimemo(deps, access, "GET", `/memo/notepads/${id}`)
    if (status === 404) return null
    if (status < 200 || status >= 300) {
      throw new ConnectedAppRequestError(statusError(status, data))
    }
    const notepad = isRecord(data) ? toNotepad(data.notepad) : null
    return notepad && notepad.status !== "DELETED" ? notepad : null
  }

  let notepad: MaimemoNotepad | null = null
  const cachedId = context.notepadIds.get(title)
  if (cachedId) notepad = await read(cachedId)
  if (!notepad) {
    context.notepadIds.delete(title)
    const id = await findNotepadId(deps, access, title)
    if (!id) return create()
    context.notepadIds.set(title, id)
    notepad = await read(id)
    if (!notepad) return create()
  }

  const listed = new Set(
    notepad.list.flatMap((item) => (item.type === "WORD" && item.word ? [item.word] : [])),
  )
  const added = spellings.filter((spelling) => !listed.has(spelling))
  const duplicates = spellings.length - added.length
  if (added.length === 0) return { ok: true, saved: 0, duplicates }

  await callMaimemo(deps, access, "POST", `/memo/notepads/${notepad.id}`, {
    id: notepad.id,
    notepad: {
      status: notepad.status,
      content: appendWordsToNotepadContent(notepad.content, added, chapter),
      title: notepad.title,
      brief: notepad.brief,
      tags: notepad.tags,
    },
  })
  return { ok: true, saved: added.length, duplicates }
}
