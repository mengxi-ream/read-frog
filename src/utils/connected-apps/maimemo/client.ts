import type {
  ConnectedAppError,
  ConnectedAppRequestDeps,
  ConnectedAppSaveSuccess,
  MaimemoNotepadOption,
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
  type: string
  createdAt: string | null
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
    type: typeof value.type === "string" ? value.type : "",
    createdAt: typeof value.created_time === "string" ? value.created_time : null,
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

const toOption = ({ id, title, createdAt }: BriefNotepad): MaimemoNotepadOption => ({
  id,
  title,
  createdAt,
})

/**
 * The reader's notepads a save can write to: not deleted, and not Maimemo's
 * favorites (type FAVORITE), which saving was never tried on. All pages or an
 * error, never some of them, so a picker never offers to make a notepad the
 * reader has.
 */
export async function listMaimemoNotepads(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
): Promise<MaimemoNotepadOption[]> {
  const notepads: MaimemoNotepadOption[] = []
  for (let offset = 0; ; offset += NOTEPAD_PAGE_SIZE) {
    const data = await callMaimemo(
      deps,
      access,
      "GET",
      `/memo/notepads?limit=${NOTEPAD_PAGE_SIZE}&offset=${offset}`,
    )
    const page = Array.isArray(data.notepads) ? data.notepads : []
    for (const notepad of page.map(toBriefNotepad)) {
      if (notepad && notepad.status !== "DELETED" && notepad.type !== "FAVORITE") {
        notepads.push(toOption(notepad))
      }
    }
    if (page.length < NOTEPAD_PAGE_SIZE) return notepads
  }
}

/**
 * Makes a notepad with no words yet, not public. Maimemo refuses empty
 * content (400 `notepad_invalid_content`, 2026-12-19); content of only a
 * chapter line got past that check, so the notepad starts with the day's.
 */
export async function createMaimemoNotepad(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
  notepad: { title: string; brief: string; now: Date },
): Promise<MaimemoNotepadOption> {
  const { status, data } = await requestMaimemo(deps, access, "POST", "/memo/notepads", {
    notepad: {
      status: NEW_NOTEPAD_STATUS,
      content: createNotepadContent([], formatNotepadChapterDate(notepad.now)),
      title: notepad.title,
      brief: notepad.brief,
      tags: [],
    },
  })
  if (status < 200 || status >= 300) {
    const details = answerDetails(status, data)
    if (details.code === "notepad_invalid_notepad_count") {
      throw new ConnectedAppRequestError({ kind: "rejected", reason: "notepad_limit", ...details })
    }
    throw new ConnectedAppRequestError(statusError(status, data))
  }
  const created = isRecord(data) ? toBriefNotepad(data.notepad) : null
  if (!created) {
    throw new ConnectedAppRequestError({
      kind: "rejected",
      reason: "unknown",
      message: "Maimemo answered without the notepad it made",
    })
  }
  return toOption(created)
}

/**
 * The spelling Maimemo knows for each of `words`, in order. Its lookup is
 * case-sensitive, so a word capitalized at the start of a sentence is looked
 * up in lowercase too; the exact spelling wins. Null for a word it knows in
 * neither way.
 */
async function resolveSpellings(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
  words: readonly string[],
): Promise<Array<string | null>> {
  const spellings = [...new Set(words.flatMap((word) => [word, word.toLowerCase()]))]
  const data = await callMaimemo(deps, access, "POST", "/memo/vocabulary/query", { spellings })
  const known = new Set(
    (Array.isArray(data.voc) ? data.voc : [])
      .map((voc) => (isRecord(voc) && typeof voc.spelling === "string" ? voc.spelling : null))
      .filter((spelling) => spelling !== null),
  )
  return words.map((word) => {
    if (known.has(word)) return word
    return known.has(word.toLowerCase()) ? word.toLowerCase() : null
  })
}

export interface MaimemoSaveContext {
  /** When the save happens: the day's chapter is the reader's local date. */
  now: Date
}

/**
 * An answer about the notepad itself that means it can't be used: gone, or
 * an id Maimemo can't read (400 `common_invalid_res_id`, as any id not of
 * its making gets, 2026-12-19). A 403 here, when the word lookup went
 * through, is taken as a notepad of another Maimemo account (untested).
 */
function isNotepadGone(status: number, body: unknown): boolean {
  if (status === 404 || status === 403) return true
  return status === 400 && answerDetails(status, body).code === "common_invalid_res_id"
}

function notepadMissing(answer?: { status: number; data: unknown }): ConnectedAppRequestError {
  return new ConnectedAppRequestError({
    kind: "needs_setup",
    reason: "notepad_missing",
    ...(answer && answerDetails(answer.status, answer.data)),
  })
}

async function readNotepad(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
  id: string,
): Promise<MaimemoNotepad> {
  const answer = await requestMaimemo(
    deps,
    access,
    "GET",
    `/memo/notepads/${encodeURIComponent(id)}`,
  )
  if (isNotepadGone(answer.status, answer.data)) throw notepadMissing(answer)
  if (answer.status < 200 || answer.status >= 300) {
    throw new ConnectedAppRequestError(statusError(answer.status, answer.data))
  }
  const notepad = isRecord(answer.data) ? toNotepad(answer.data.notepad) : null
  if (!notepad || notepad.status === "DELETED") throw notepadMissing()
  return notepad
}

/**
 * Adds the words to the notepad. A notepad's update takes all its fields, so
 * it is read, changed and written back: the caller runs one save per notepad
 * at a time. The word lookup and the read go out together; when both fail,
 * the lookup's failure is the one told, as it says whether Maimemo takes
 * Read Frog's calls at all.
 *
 * A word Maimemo's dictionary lacks is left out and the rest are saved; the
 * result says which. Only when it has none of them does the save fail.
 */
export async function saveMaimemoWords(
  deps: ConnectedAppRequestDeps,
  access: MaimemoAccess,
  payload: Pick<MaimemoSavePayload, "notepadId" | "words">,
  context: MaimemoSaveContext,
): Promise<ConnectedAppSaveSuccess> {
  const [lookup, read] = await Promise.allSettled([
    resolveSpellings(deps, access, payload.words),
    readNotepad(deps, access, payload.notepadId),
  ])
  if (lookup.status === "rejected") throw lookup.reason
  const unknown = lookup.value.flatMap((spelling, index) => (spelling === null ? [index] : []))
  const unknownWord: ConnectedAppError = {
    kind: "rejected",
    reason: "unknown_word",
    word: payload.words[unknown[0] ?? 0],
  }
  if (unknown.length === payload.words.length) throw new ConnectedAppRequestError(unknownWord)
  if (read.status === "rejected") throw read.reason
  const spellings = [...new Set(lookup.value.filter((spelling) => spelling !== null))]
  const notepad = read.value

  const listed = new Set(
    notepad.list.flatMap((item) => (item.type === "WORD" && item.word ? [item.word] : [])),
  )
  const added = spellings.filter((spelling) => !listed.has(spelling))
  const found = {
    duplicates: spellings.length - added.length,
    notepadTitle: notepad.title,
    ...(unknown.length > 0 && {
      notSaved: {
        noteIndexes: unknown,
        words: [...new Set(unknown.flatMap((index) => payload.words[index] ?? []))],
        error: unknownWord,
      },
    }),
  }
  if (added.length === 0) return { ok: true, saved: 0, ...found }

  const answer = await requestMaimemo(
    deps,
    access,
    "POST",
    `/memo/notepads/${encodeURIComponent(notepad.id)}`,
    {
      id: notepad.id,
      notepad: {
        status: notepad.status,
        content: appendWordsToNotepadContent(
          notepad.content,
          added,
          formatNotepadChapterDate(context.now),
        ),
        title: notepad.title,
        brief: notepad.brief,
        tags: notepad.tags,
      },
    },
  )
  if (isNotepadGone(answer.status, answer.data)) throw notepadMissing(answer)
  if (answer.status < 200 || answer.status >= 300) {
    throw new ConnectedAppRequestError(statusError(answer.status, answer.data))
  }
  return { ok: true, saved: added.length, ...found }
}
