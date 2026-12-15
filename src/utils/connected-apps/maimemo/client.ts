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
// constant, so the reader's token is only ever sent here. Rate limits: 20
// requests per 10 s, 40 per 60 s, 2000 per 5 h.
export const MAIMEMO_API_BASE = "https://open.maimemo.com/open/api/v1"

const NOTEPAD_PAGE_SIZE = 100
// A notepad Read Frog makes is not public: one marked PUBLISHED may be.
const NEW_NOTEPAD_STATUS = "UNPUBLISHED"

export interface MaimemoNotepad {
  id: string
  status: string
  content: string
  title: string
  brief: string
  tags: string[]
  list: Array<{ type: string; data: { chapter?: string; word?: string } }>
}

interface BriefNotepad {
  id: string
  title: string
  status: string
}

function statusError(status: number, message?: string): ConnectedAppError {
  if (status === 401 || status === 403) return { kind: "needs_setup", reason: "bad_token", message }
  if (status === 429) return { kind: "unavailable", reason: "rate_limited", message }
  if (status >= 500) return { kind: "unavailable", reason: "http_error", message }
  return { kind: "rejected", reason: "unknown", message }
}

function firstErrorMessage(body: unknown): string | undefined {
  if (!isRecord(body) || !Array.isArray(body.errors)) return undefined
  const [first] = body.errors as unknown[]
  if (!isRecord(first)) return undefined
  const code = typeof first.code === "string" ? first.code : ""
  const msg = typeof first.msg === "string" ? first.msg : ""
  return [code, msg].filter(Boolean).join(": ") || undefined
}

/**
 * One call. Maimemo wraps answers as `{ success, data, errors }` (a failure
 * reads `{"errors":[{"code":"common_unauthorized",…}],"success":false}`);
 * an answer without `data` is taken as the data itself.
 */
async function requestMaimemo(
  deps: ConnectedAppRequestDeps,
  token: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<{ status: number; data: unknown }> {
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
  if (!response.ok) {
    return { status: response.status, data: json }
  }
  if (isRecord(json) && json.success === false) {
    const message = firstErrorMessage(json)
    const unauthorized = message?.startsWith("common_unauthorized") ?? false
    throw new ConnectedAppRequestError(statusError(unauthorized ? 401 : 400, message))
  }
  return { status: response.status, data: isRecord(json) && "data" in json ? json.data : json }
}

async function callMaimemo(
  deps: ConnectedAppRequestDeps,
  token: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<Record<string, unknown>> {
  const { status, data } = await requestMaimemo(deps, token, method, path, body)
  if (status < 200 || status >= 300) {
    throw new ConnectedAppRequestError(statusError(status, firstErrorMessage(data)))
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

function toNotepad(value: unknown): MaimemoNotepad | null {
  const brief = toBriefNotepad(value)
  if (!brief || !isRecord(value)) return null
  return {
    ...brief,
    content: typeof value.content === "string" ? value.content : "",
    brief: typeof value.brief === "string" ? value.brief : "",
    tags: Array.isArray(value.tags) ? value.tags.filter((tag) => typeof tag === "string") : [],
    list: Array.isArray(value.list) ? (value.list as MaimemoNotepad["list"]) : [],
  }
}

/** Every notepad that is not deleted, page by page, until `stop` says enough. */
async function forEachNotepad(
  deps: ConnectedAppRequestDeps,
  token: string,
  stop: (notepad: BriefNotepad) => boolean,
): Promise<void> {
  for (let offset = 0; ; offset += NOTEPAD_PAGE_SIZE) {
    const data = await callMaimemo(
      deps,
      token,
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

/** The check behind "Connect": a token Maimemo takes can list notepads. */
export async function probeMaimemo(deps: ConnectedAppRequestDeps, token: string): Promise<void> {
  await callMaimemo(deps, token, "GET", "/memo/notepads?limit=1&offset=0")
}

export async function listMaimemoNotepadTitles(
  deps: ConnectedAppRequestDeps,
  token: string,
): Promise<string[]> {
  const titles: string[] = []
  await forEachNotepad(deps, token, (notepad) => {
    titles.push(notepad.title)
    return false
  })
  return [...new Set(titles)]
}

async function findNotepadId(deps: ConnectedAppRequestDeps, token: string, title: string) {
  let id: string | null = null
  await forEachNotepad(deps, token, (notepad) => {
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
  token: string,
  words: readonly string[],
): Promise<string[]> {
  const spellings = [...new Set(words.flatMap((word) => [word, word.toLowerCase()]))]
  const data = await callMaimemo(deps, token, "POST", "/memo/vocabulary/query", { spellings })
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
  token: string,
  payload: Pick<MaimemoSavePayload, "notepadTitle" | "notepadBrief" | "words">,
  context: MaimemoSaveContext,
): Promise<ConnectedAppSaveSuccess> {
  const spellings = [...new Set(await resolveSpellings(deps, token, payload.words))]
  const chapter = formatNotepadChapterDate(context.now)
  const title = payload.notepadTitle

  const create = async (): Promise<ConnectedAppSaveSuccess> => {
    const data = await callMaimemo(deps, token, "POST", "/memo/notepads", {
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
    const { status, data } = await requestMaimemo(deps, token, "GET", `/memo/notepads/${id}`)
    if (status === 404) return null
    if (status < 200 || status >= 300) {
      throw new ConnectedAppRequestError(statusError(status, firstErrorMessage(data)))
    }
    const notepad = isRecord(data) ? toNotepad(data.notepad) : null
    return notepad && notepad.status !== "DELETED" ? notepad : null
  }

  let notepad: MaimemoNotepad | null = null
  const cachedId = context.notepadIds.get(title)
  if (cachedId) notepad = await read(cachedId)
  if (!notepad) {
    context.notepadIds.delete(title)
    const id = await findNotepadId(deps, token, title)
    if (!id) return create()
    context.notepadIds.set(title, id)
    notepad = await read(id)
    if (!notepad) return create()
  }

  const listed = new Set(
    notepad.list.filter((item) => item.type === "WORD").map((item) => item.data.word),
  )
  const added = spellings.filter((spelling) => !listed.has(spelling))
  const duplicates = spellings.length - added.length
  if (added.length === 0) return { ok: true, saved: 0, duplicates }

  await callMaimemo(deps, token, "POST", `/memo/notepads/${notepad.id}`, {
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
