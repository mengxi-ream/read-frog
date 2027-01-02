import type { NoteOriginInput } from "@read-frog/definitions"
import type { LayoutCall, LayoutCallResult } from "@read-frog/layout-engine/contract"
import type { SaveNoteRequest, SaveNoteResult } from "../use-save-note"
import type { ActionWrite } from "./writes"
import type { SurfaceByFeature } from "@/types/analytics"
import type { ConnectedAppId, SaveDestination } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type {
  ConnectedAppError,
  ConnectedAppSavePayload,
  ConnectedAppSaveResult,
} from "@/utils/connected-apps/types"
import type { NotebaseRowWriteResult } from "@/utils/layout-calls/notebase"
import type { LayoutQueries } from "@/utils/layout-calls/queries"
import type { CustomActionFunctionName } from "@/utils/layout-host/functions"
import type { ExtensionORPCClient } from "@/utils/orpc/client-context"
import { ORPCError } from "@orpc/client"
import { NOTEBASE_ROW_CREATE_MANY_MAX_ROWS } from "@read-frog/api-contract"
import { isSameLanguage, resolveLanguage } from "@read-frog/definitions"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { textToAnkiHtml } from "@/utils/connected-apps/anki/note-type"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { i18n } from "@/utils/i18n"
import { listArg, textArg } from "@/utils/layout-calls/args"
import { createMergeQueue } from "@/utils/layout-calls/merge-queue"
import { createNotebaseRows, findNotebaseValues } from "@/utils/layout-calls/notebase"
import { notebaseFindQuery, vocabProfilesQuery } from "@/utils/layout-calls/queries"
import { CUSTOM_ACTION_FUNCTIONS } from "@/utils/layout-host/functions"
import { trackNoteSaveCompleted, trackNoteSaveRequested } from "@/utils/note-save/analytics"
import {
  isORPCNoteLimitExceededError,
  isORPCNotFoundError,
  isORPCUnauthorizedError,
  isORPCValidationError,
} from "@/utils/notebase/errors"
import { getConnectedAppErrorText } from "../connected-app-toasts"
import { actionWriteOf, ankiWriteOf, maimemoWriteOf, notebaseWriteOf } from "./writes"

// What each function of CUSTOM_ACTION_FUNCTIONS does, for a card. The engine
// hands over a batch of calls to one function and wants one answer per call;
// a press is a batch of one, a group's "save all" a batch of many.
//
// An argument comes as the layout wrote it, whatever that is. Each function
// takes its own through args.ts. A read left with nothing it can use gives
// nil; a write left with nothing to save is refused, and its trigger says why
// (writes.ts).
//
// Writes go through a queue per place (merge-queue.ts), so the presses that
// come while one save runs are saved together by the next.

export type CustomActionFunction = (calls: readonly LayoutCall[]) => Promise<LayoutCallResult[]>

/** One per declared function: leaving one out does not compile. */
export type CustomActionFunctions = Record<CustomActionFunctionName, CustomActionFunction>

/** What the reader is told that a trigger cannot say (toasts.ts). */
export interface LayoutCallNotices {
  signInToSave: () => void
  notebaseMissing: () => void
  noteLimitReached: () => void
  notebaseFailed: (notSaved: number, error: unknown) => void
  appFailed: (app: ConnectedAppId, error: ConnectedAppError) => void
  /** `words`: the words Maimemo's dictionary lacks, when that is why. */
  appPartlySaved: (
    app: ConnectedAppId,
    notSaved: number,
    error: ConnectedAppError,
    words: readonly string[],
  ) => void
}

export interface LayoutCallDeps {
  client: {
    vocab: Pick<ExtensionORPCClient["vocab"], "profiles">
    notebaseRow: Pick<ExtensionORPCClient["notebaseRow"], "lookup" | "create" | "createMany">
  }
  /** What the queries answered and which notes are saved, shared by a page (queries.ts). */
  queries: LayoutQueries
  /**
   * Who is signed in now, as the account itself says: what is read is kept
   * under it, so another account that signs in on this browser never gets
   * it. Null signed out.
   */
  readUserId: () => Promise<string | null>
  /** Saves to Anki or Maimemo, which only the background reaches. */
  saveToApp: (payload: ConnectedAppSavePayload) => Promise<ConnectedAppSaveResult>
  /** An action that can run, by its id, as the config has it now. */
  findAction: (id: string) => SelectionToolbarCustomAction | null
  /** Saves as an action's own save button does. */
  saveNotes: (request: SaveNoteRequest) => Promise<SaveNoteResult>
  /** Settles once the dialog such a save opened is closed. */
  dialogClosed: () => Promise<void>
  /** Where a note saved now comes from. */
  getOrigin: () => NoteOriginInput | null
  surface: SurfaceByFeature["note_save"]
  notices: LayoutCallNotices
}

const NOT_DONE: LayoutCallResult = { ok: false }
const DONE: LayoutCallResult = { ok: true }
/**
 * A read that failed: the card keeps what it showed and asks again, where
 * NOT_DONE has it show nothing. Without words: nothing shows a read's
 * failure.
 */
const READ_FAILED: LayoutCallResult = { ok: false, error: "" }

/**
 * The server will not take the request, ask as often as one may (a 4xx):
 * nobody is signed in, the Notebase is not this account's, an id cannot be
 * read. Not the two a later try gets past: it took too long (408), or came
 * with too many others (429).
 */
function isRefused(error: unknown): boolean {
  if (!(error instanceof ORPCError)) return false
  const { status } = error
  return status >= 400 && status < 500 && status !== 408 && status !== 429
}
/** A save that did not happen and may be tried again: the trigger says so. */
const failedSave = (): LayoutCallResult => ({
  ok: false,
  error: i18n.t("connectedApps.toast.notSaved"),
})

/** An app's failure as a trigger shows it: refused when asking again cannot help. */
function appFailure(app: ConnectedAppId, error: ConnectedAppError): LayoutCallResult {
  if (error.reason === "unknown_word") {
    return { ok: false, error: i18n.t("layoutCalls.unknownWord"), refused: true }
  }
  return {
    ok: false,
    error: getConnectedAppErrorText(app, error).title,
    ...(error.kind === "rejected" && { refused: true }),
  }
}

/** An action's results are keyed by field name, where a layout names fields by id. */
function resultOf({ action, fields }: ActionWrite): Record<string, unknown> {
  return Object.fromEntries(
    action.outputSchema.flatMap((field) =>
      Object.hasOwn(fields, field.id) ? [[field.name, fields[field.id]]] : [],
    ),
  )
}

/** What `vocab.profiles` answers, as far as a layout shows it. */
interface VocabLevels {
  profiles: Array<{ lang: string; level: string; testedWords?: number }>
  /** The languages the reader is not learning, with a level or without. */
  skipped: string[]
}

/** A language alone, with no script or region to say which variety. */
const OPEN_TAG = /^[a-z]{2,3}$/i

/**
 * Which of the reader's languages a layout's `lang` names, read as every tag
 * in Read Frog is (`resolveLanguage`): a region names a script of Chinese, so
 * "zh-TW" is Traditional and never Simplified, whichever the list has first.
 *
 * `leveled`: the languages the server keeps a level for. `skipped`: the ones
 * the reader is not learning, a level kept or not.
 *
 * A tag that names a variety takes that one, else another of the same language
 * in the same script ("pt-PT" for "pt-BR"), from either list: one the reader is
 * not learning then shows nothing, and no other's level in its place. A tag
 * that leaves the variety open (plain "zh", "pt") means the one the reader has
 * a level in, not one they only said they skip.
 */
function findLanguage(leveled: readonly string[], skipped: readonly string[], lang: string) {
  const wanted = resolveLanguage(lang)
  if (wanted === null) return undefined
  type Test = (tag: string) => boolean
  const isVariety: Test = (tag) => resolveLanguage(tag) === wanted
  const isSame: Test = (tag) => {
    const known = resolveLanguage(tag)
    return known !== null && isSameLanguage(known, wanted)
  }
  const pick = (tags: readonly string[], tests: readonly Test[]) =>
    tests.map((test) => tags.find(test)).find((tag) => tag !== undefined)
  if (!OPEN_TAG.test(lang.trim())) return pick([...leveled, ...skipped], [isVariety, isSame])
  const isRelated: Test = (tag) => resolveLanguage(tag)?.split("-")[0] === wanted.split("-")[0]
  const tests = [isVariety, isSame, isRelated]
  return pick(leveled, tests) ?? pick(skipped, tests)
}

export function createCustomActionFunctions(deps: LayoutCallDeps): CustomActionFunctions {
  const { client, queries, notices } = deps

  // A note's id, fixed at the first press of its trigger and the same on
  // every later try, whichever way the save takes (straight, a dialog, after
  // a sign-in): the server then tells a note that is there already from a new
  // one, and a save whose answer got lost is not made twice. A note is the
  // same when what is saved of it is (its write's `key`, writes.ts), not when
  // its call is: one word would be saved once for every answer that gives it
  // other examples, in a list that no note keeps.
  const noteIds = new Map<string, string>()
  const noteIdOf = (key: string) => {
    const id = noteIds.get(key) ?? getRandomUUID()
    noteIds.set(key, id)
    return id
  }

  const tracked = (noteCount: number, destination: SaveDestination) => ({
    surface: deps.surface,
    saveSource: "custom_action" as const,
    noteCount,
    destination,
  })

  /** A Notebase's row that was not created, as its trigger shows it. */
  const rowFailure = (error: unknown): LayoutCallResult => {
    // Signed out since the card opened: the trigger is as it was.
    if (isORPCUnauthorizedError(error)) return NOT_DONE
    if (isORPCNotFoundError(error)) {
      return { ok: false, error: i18n.t("layoutCalls.notebaseMissing.title") }
    }
    if (isORPCValidationError(error)) {
      return { ok: false, error: i18n.t("layoutCalls.invalidContent"), refused: true }
    }
    return failedSave()
  }

  const tellRowFailures = (results: readonly NotebaseRowWriteResult[]) => {
    const failures = results.flatMap((result) => (result.ok ? [] : [result.error]))
    const [first] = failures
    if (first === undefined) return
    if (isORPCUnauthorizedError(first)) notices.signInToSave()
    else if (isORPCNotFoundError(first)) notices.notebaseMissing()
    else if (isORPCNoteLimitExceededError(first)) notices.noteLimitReached()
    else notices.notebaseFailed(failures.length, first)
  }

  interface NotebaseNote {
    id: string
    cells: Record<string, unknown>
  }

  const notebaseRows = createMergeQueue<NotebaseNote, LayoutCallResult>({
    max: NOTEBASE_ROW_CREATE_MANY_MAX_ROWS,
    run: async (notebaseId, pressed) => {
      const startedAt = Date.now()
      const origin = deps.getOrigin() ?? undefined
      // Two triggers may hold one note: it is sent once, and both hear of it.
      const rows = [...new Map(pressed.map((note) => [note.id, note])).values()]
      trackNoteSaveRequested({ ...tracked(rows.length, "notebase"), editedNoteCount: 0 })
      const results = await createNotebaseRows(
        client.notebaseRow,
        notebaseId,
        rows.map(({ id, cells }) => ({ id, cells, ...(origin && { origin }) })),
        { analytics: { surface: "custom_action", isGuide: false } },
      )
      const failed = results.find((result) => !result.ok)
      trackNoteSaveCompleted({
        ...tracked(rows.length, "notebase"),
        path: "direct",
        isGuide: false,
        startedAt,
        ...(failed && { failureReason: classifyFailureReason(failed.error) }),
      })
      const saved = rows.flatMap((row, index) => (results[index]!.ok ? [row.id] : []))
      if (saved.length > 0) queries.noteSaved(notebaseId, saved)
      tellRowFailures(results)
      const answers = new Map(
        rows.map((row, index) => {
          const result = results[index]!
          return [row.id, result.ok ? DONE : rowFailure(result.error)]
        }),
      )
      return pressed.map((note) => answers.get(note.id)!)
    },
  })

  /**
   * Sends one app's notes and answers each: `refusedAt` gives what the app's
   * answer says of one.
   */
  const saveToApp = async (
    payload: ConnectedAppSavePayload,
    count: number,
    refusedAt: (index: number, notSaved: readonly number[]) => boolean,
  ): Promise<LayoutCallResult[]> => {
    const answers = (result: LayoutCallResult) => Array.from({ length: count }, () => result)
    const saved = await deps.saveToApp(payload)
    if (!saved.ok) {
      notices.appFailed(payload.app, saved.error)
      return answers(appFailure(payload.app, saved.error))
    }
    const { notSaved } = saved
    if (!notSaved) return answers(DONE)
    const failure = appFailure(payload.app, notSaved.error)
    const results = answers(DONE).map((done, index) =>
      refusedAt(index, notSaved.noteIndexes) ? failure : done,
    )
    notices.appPartlySaved(
      payload.app,
      results.filter((result) => !result.ok).length,
      notSaved.error,
      notSaved.words ?? [],
    )
    return results
  }

  // Keyed by deck and note type, which no line break can be part of.
  const ankiNotes = createMergeQueue<Record<string, unknown>, LayoutCallResult>({
    run: async (key, notes) => {
      const [deckName = "", modelName = ""] = key.split("\n")
      return await saveToApp(
        {
          app: "anki",
          deckName,
          modelName,
          requiredFields: [...new Set(notes.flatMap((fields) => Object.keys(fields)))],
          notes: notes.map((fields) => ({
            fields: Object.fromEntries(
              Object.entries(fields).map(([name, value]) => [name, textToAnkiHtml(String(value))]),
            ),
          })),
        },
        notes.length,
        (index, notSaved) => notSaved.includes(index),
      )
    },
  })

  const maimemoWords = createMergeQueue<string, LayoutCallResult>({
    run: async (notepadId, pressed) => {
      // Two triggers may hold one word: it is sent once, and both hear of it.
      const words = [...new Set(pressed)]
      return await saveToApp(
        { app: "maimemo", notepadId, words },
        pressed.length,
        (index, notSaved) => notSaved.includes(words.indexOf(pressed[index]!)),
      )
    },
  })

  interface ActionNote {
    id: string
    result: Record<string, unknown>
  }

  // Keyed by the action and where it saves.
  const actionNotes = createMergeQueue<ActionNote, LayoutCallResult>({
    max: NOTEBASE_ROW_CREATE_MANY_MAX_ROWS,
    run: async (key, pressed) => {
      const [actionId = "", to = ""] = key.split("\n")
      const action = deps.findAction(actionId)
      if (!action)
        return pressed.map(() => ({ ok: false, error: i18n.t("layoutCalls.actionMissing") }))
      // Two triggers may hold one note: it is sent once, and both hear of it.
      const notes = [...new Map(pressed.map((note) => [note.id, note])).values()]
      const position = (note: ActionNote) => notes.findIndex(({ id }) => id === note.id)
      const saved = await deps.saveNotes({
        action,
        results: notes.map((note) => note.result),
        rowIds: notes.map((note) => note.id),
        surface: deps.surface,
        origin: deps.getOrigin(),
        // The triggers say what was saved.
        quiet: true,
        ...(to && { destination: to as SaveDestination }),
      })
      // A dialog took over. It may save the notes itself, into the Notebase
      // it makes for the action. Closed without that (the reader goes to sign
      // in, or backed out), some may be in all the same: a try that failed
      // had put part of them in. The rest keep their ids, so a save that
      // follows the sign-in is not made again by the next press.
      if (saved.outcome === "dialog_opened") {
        await deps.dialogClosed()
        return pressed.map((note) => (queries.isSaved(note.id) ? DONE : NOT_DONE))
      }
      const app = saved.destination === "notebase" ? null : saved.destination
      if (saved.outcome === "failed") {
        const failure = app && saved.error ? appFailure(app, saved.error) : failedSave()
        // Some may be in all the same: there from an earlier try, when one
        // after them could not go in.
        return pressed.map((note) => (queries.isSaved(note.id) ? DONE : failure))
      }
      const refused = new Set(saved.notSaved?.noteIndexes)
      return pressed.map((note) =>
        app && saved.notSaved && refused.has(position(note))
          ? appFailure(app, saved.notSaved.error)
          : DONE,
      )
    },
  })

  /**
   * Runs each call on its own, never letting one that rejects fail the others.
   * `rejected`: what a call that rejects answers.
   */
  const each = async (
    calls: readonly LayoutCall[],
    run: (call: LayoutCall) => Promise<LayoutCallResult>,
    rejected: (error: unknown) => LayoutCallResult,
  ): Promise<LayoutCallResult[]> =>
    await Promise.all(calls.map(async (call) => await run(call).catch(rejected)))

  /** A save that could not even be sent is told, with another try: not a return to "Save". */
  const eachSave = (
    calls: readonly LayoutCall[],
    run: (call: LayoutCall) => Promise<LayoutCallResult>,
  ) => each(calls, run, failedSave)

  // The one account this card's reads were answered for; null once another
  // signed in, whose card may still show what the first one read.
  let reader: string | null | undefined

  /**
   * Reads for whoever is signed in now: nothing signed out, and what is kept
   * is kept under that account (`userId`).
   *
   * `rejected`: what a read that rejects answers. That it failed, only when
   * asking again may help and the card shows nothing of another account:
   * the card keeps what it shows through a failure. Else that there is
   * nothing: the server will not take the request (`isRefused`).
   */
  const readAs = async (
    calls: readonly LayoutCall[],
    read: (
      userId: string,
      rejected: (error: unknown) => LayoutCallResult,
    ) => Promise<LayoutCallResult[]>,
  ): Promise<LayoutCallResult[]> => {
    const userId = await deps.readUserId().catch(() => null)
    if (userId === null) return calls.map(() => NOT_DONE)
    reader = reader === undefined || reader === userId ? userId : null
    const isOnlyReader = reader === userId
    return await read(userId, (error) =>
      isOnlyReader && !isRefused(error) ? READ_FAILED : NOT_DONE,
    )
  }

  return {
    "vocab.profile": (calls) =>
      readAs(calls, async (userId, rejected) => {
        let levels: VocabLevels
        try {
          levels = await queries.client.query({
            ...vocabProfilesQuery(userId),
            queryFn: async () => {
              const read = await client.vocab.profiles()
              return { profiles: read.profiles, skipped: read.skipped ?? [] }
            },
          })
        } catch (error) {
          return calls.map(() => rejected(error))
        }
        const { profiles, skipped } = levels
        const leveled = profiles.map((profile) => profile.lang)
        return calls.map(({ args }) => {
          const lang = findLanguage(leveled, skipped, textArg(args.lang) ?? "")
          // The server keeps the level of a language the reader is not
          // learning, and lists it still; the settings show none for it. Which
          // language is meant is settled before that: each script of Chinese
          // has a level of its own, and the other's is not shown in its place.
          const profile = profiles.find(
            (entry) => entry.lang === lang && !skipped.includes(entry.lang),
          )
          if (!profile) return NOT_DONE
          // "unsure" is a place to start from, not a level to show.
          const value = {
            ...(profile.level !== "unsure" && { level: profile.level }),
            ...(profile.testedWords !== undefined && { testedWords: profile.testedWords }),
          }
          return Object.keys(value).length > 0 ? { ok: true, value } : NOT_DONE
        })
      }),

    "notebase.find": (calls) =>
      readAs(calls, (userId, rejected) =>
        each(
          calls,
          async ({ args }) => {
            const notebaseId = textArg(args.notebase)
            const values = listArg(args.values)
            // Nothing to ask about: no request.
            if (notebaseId === undefined || values.length === 0) return NOT_DONE
            const [columnId, showColumnId] = [textArg(args.column), textArg(args.show)]
            const input = {
              notebaseId,
              values,
              ...(columnId !== undefined && { columnId }),
              ...(showColumnId !== undefined && { showColumnId }),
            }
            const value = await queries.client.query({
              ...notebaseFindQuery(userId, input),
              queryFn: () => findNotebaseValues(client.notebaseRow, input),
            })
            return { ok: true, value }
          },
          rejected,
        ),
      ),

    // Signed out, the server says so (rowFailure): no guess from here, which
    // is wrong while the session is still loading.
    "notebase.add": (calls) =>
      eachSave(calls, async (call) => {
        const write = notebaseWriteOf(call)
        if (!write.ok) return write
        const { notebaseId, cells, key } = write
        return await notebaseRows.push(notebaseId, { id: noteIdOf(key), cells })
      }),

    "action.save": (calls) =>
      eachSave(calls, async (call) => {
        const write = actionWriteOf(call, deps.findAction)
        if (!write.ok) return write
        return await actionNotes.push(`${write.action.id}\n${write.to ?? ""}`, {
          id: noteIdOf(write.key),
          result: resultOf(write),
        })
      }),

    "anki.add": (calls) =>
      eachSave(calls, async (call) => {
        const write = ankiWriteOf(call)
        if (!write.ok) return write
        return await ankiNotes.push(`${write.deck}\n${write.type}`, write.fields)
      }),

    "maimemo.add": (calls) =>
      eachSave(calls, async (call) => {
        const write = maimemoWriteOf(call)
        if (!write.ok) return write
        return await maimemoWords.push(write.notepad, write.word)
      }),
  }
}

/**
 * What a mount's `calls.run` is: each call goes to its function, in a batch
 * with the others for that function, and the answers come back in the calls'
 * order. A function that rejects leaves its reads without a value and shows
 * its saves as failed.
 */
export function createLayoutCallRunner(functions: CustomActionFunctions) {
  return async (calls: readonly LayoutCall[]): Promise<LayoutCallResult[]> => {
    const results: LayoutCallResult[] = calls.map(() => NOT_DONE)
    const byFunction = new Map<string, Array<{ call: LayoutCall; index: number }>>()
    calls.forEach((call, index) => {
      const entries = byFunction.get(call.name) ?? []
      byFunction.set(call.name, [...entries, { call, index }])
    })
    await Promise.all(
      [...byFunction].map(async ([name, entries]) => {
        if (!Object.hasOwn(functions, name)) return
        const fn = name as CustomActionFunctionName
        const answers = await functions[fn](entries.map((entry) => entry.call)).catch(() => [])
        const missing = CUSTOM_ACTION_FUNCTIONS[fn].kind === "mutation" ? failedSave() : NOT_DONE
        entries.forEach((entry, position) => {
          results[entry.index] = answers[position] ?? missing
        })
      }),
    )
    return results
  }
}
