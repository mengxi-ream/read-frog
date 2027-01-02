import type { PageWord } from "@read-frog/definitions"
import type { useStore } from "jotai"
import type { DictionaryAnswer } from "./dictionary"
import type { ConnectedAppId, SaveDestination } from "@/types/config/connected-apps"
import type {
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionNotebaseAccount,
  SelectionToolbarCustomActionNotebaseConnection,
} from "@/types/config/selection-toolbar"
import type { ConnectedAppStates } from "@/utils/connected-apps/action-settings"
import type { ConnectedAppError } from "@/utils/connected-apps/types"
import type { LinkedNotebase } from "@/utils/notebase/linked-notebase"
import {
  getConnectedAppFailureReason,
  openConnectedAppErrorSettings,
  showConnectedAppFailedToast,
} from "@/components/custom-action/connected-app-toasts"
import { showNotebaseConnectionInvalidToast } from "@/components/custom-action/notebase-toasts"
import { toastManager } from "@/components/ui/base-ui/toast"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { authClient } from "@/utils/auth/auth-client"
import { getEffectiveSaveDestination } from "@/utils/connected-apps/action-settings"
import { getConnectedAppPlace, saveResultsToConnectedApp } from "@/utils/connected-apps/save"
import { getBuiltInDictionaryAction, patchSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { layoutQueries } from "@/utils/layout-calls/queries"
import { createLimiter } from "@/utils/limiter"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { getPageNoteOrigin } from "@/utils/note-origin"
import {
  createNotebaseConnectedAccountSnapshot,
  sanitizeCustomActionNotebaseConnection,
} from "@/utils/notebase/connection"
import {
  isORPCForbiddenError,
  isORPCNoteLimitExceededError,
  isORPCNotFoundError,
  isORPCPublicAppError,
  isORPCUnauthorizedError,
  isORPCValidationError,
} from "@/utils/notebase/errors"
import { openLinkedNotebase } from "@/utils/notebase/linked-notebase"
import { buildNotebaseRowCells } from "@/utils/notebase/mapping"
import {
  buildNotebaseConnectionFromPending,
  buildNotebaseCreateInputFromPending,
  createPendingNotebaseSave,
} from "@/utils/notebase/pending-save"
import { orpc, orpcClient } from "@/utils/orpc/client"
import { queryClient } from "@/utils/tanstack-query"
import { giveNoteRoomBack, holdNoteRoom } from "./note-room"
import { AnswerRefused, SavingStopped } from "./stop"

const log = createLogger("save-words/destinations")

type Store = ReturnType<typeof useStore>

const SAVE_CONTEXT = { analytics: { surface: "custom_action", isGuide: false } } as const

/** Where the notes of one request go. */
export interface NoteDestination {
  readonly app: SaveDestination
  /** The name of the Notebase, the deck or the notepad. A Notebase that is not there yet has none. */
  readonly place: string | undefined
  /** Whether this made the Notebase. */
  readonly madeNotebase: boolean
  /** Holds room for up to so many notes, and says for how many. */
  holdRoom: (wanted: number) => Promise<number>
  /** Once for each note there was room held for. */
  giveRoomBack: () => void
  save: (word: PageWord, answer: DictionaryAnswer) => Promise<void>
}

const toOrigin = ({ origin }: PageWord) =>
  getPageNoteOrigin({ href: origin.url, title: origin.title }) ?? undefined

async function readAccount(): Promise<SelectionToolbarCustomActionNotebaseAccount> {
  const { data, error } = await authClient.getSession()
  const account = createNotebaseConnectedAccountSnapshot(data?.user)
  if (account) return account
  if (error && error.status !== 401) throw new Error(error.message ?? error.statusText)
  throw new SavingStopped("signIn", "auth_required")
}

function toastNotebaseFailure(title: string, description?: string) {
  toastManager.add({ type: "error", title, ...(description && { description }) })
}

/** What the Notebase's refusal means for the words left, or for this one. */
function toNotebaseError(error: unknown): unknown {
  if (isORPCUnauthorizedError(error)) return new SavingStopped("signIn", "auth_required")
  if (isORPCNoteLimitExceededError(error)) return new SavingStopped("noteLimit", "note_limit")
  if (isORPCForbiddenError(error)) {
    return new SavingStopped("blocked", classifyFailureReason(error), () =>
      toastNotebaseFailure(i18n.t("action.saveToNotebaseAccessDenied")),
    )
  }
  return isORPCValidationError(error) ? new AnswerRefused() : error
}

/** One at a time over all requests, so that the words waiting for a Notebase get the same one. */
const oneNotebase = createLimiter(1)

/**
 * The link to a Notebase that was being made when an answer got lost, or that could not be linked:
 * it may be there, so it is looked for before another is made.
 */
let unlinked: SelectionToolbarCustomActionNotebaseConnection | null = null

class NotebaseDestination implements NoteDestination {
  readonly app = "notebase"
  place: string | undefined
  madeNotebase = false
  private linked: Extract<LinkedNotebase, { kind: "ready" }> | null = null

  constructor(
    private readonly store: Store,
    private readonly account: SelectionToolbarCustomActionNotebaseAccount,
  ) {}

  readonly holdRoom = holdNoteRoom
  readonly giveRoomBack = giveNoteRoomBack

  /** Finds the Notebase the Dictionary is linked to. There may be none the account can save to. */
  async open(): Promise<void> {
    const action = this.readAction()
    for (const link of [action.notebaseConnection, unlinked]) {
      if (link && (await this.openLink(action, link))) {
        unlinked = null
        return
      }
    }
  }

  /** False where the account has no such Notebase. */
  private async openLink(
    action: SelectionToolbarCustomAction,
    link: SelectionToolbarCustomActionNotebaseConnection,
  ): Promise<boolean> {
    const connection = sanitizeCustomActionNotebaseConnection(link, action.outputSchema)
    if (!connection) return false
    const stopForMappings = (title?: string) =>
      new SavingStopped("blocked", "validation", () =>
        showNotebaseConnectionInvalidToast(action.id, title),
      )
    if (connection.mappings.length === 0) {
      throw stopForMappings(i18n.t("action.saveToNotebaseNoFieldSaved"))
    }
    const linked = await openLinkedNotebase(this.store, action, connection, this.account)
    if (linked.kind === "mappings_invalid") throw stopForMappings()
    if (linked.kind !== "ready") return false
    this.linked = linked
    this.place = linked.action.notebaseConnection.notebaseNameSnapshot
    return true
  }

  async save(word: PageWord, answer: DictionaryAnswer): Promise<void> {
    try {
      const isInNewNotebase =
        this.linked === null && (await oneNotebase(() => this.openOrMake(word, answer)))
      if (!isInNewNotebase) await this.addNote(word, answer)
    } catch (error) {
      // The note has the word's id: it is there from a save whose answer got lost.
      if (isORPCPublicAppError(error, "RESOURCE_ALREADY_EXISTS")) {
        if (this.linked) this.tellCards(this.linked.action.notebaseConnection.notebaseId, word)
        return
      }
      // Deleted meanwhile: the next word finds that out, and makes a new one.
      if (isORPCNotFoundError(error)) this.linked = null
      throw toNotebaseError(error)
    }
  }

  private readAction(): SelectionToolbarCustomAction {
    return getBuiltInDictionaryAction(this.store.get(configFieldsAtomMap.selectionToolbar))
  }

  /** A card on the page may have looked the Notebase up: it asks again (queries.ts). */
  private tellCards(notebaseId: string, word: PageWord) {
    layoutQueries.noteSaved(notebaseId, [word.id])
  }

  private async addNote(word: PageWord, answer: DictionaryAnswer) {
    const { action, schema } = this.linked!
    const { notebaseId } = action.notebaseConnection
    await orpcClient.notebaseRow.create(
      {
        notebaseId,
        data: {
          id: word.id,
          cells: buildNotebaseRowCells(action, schema, answer).cells,
          origin: toOrigin(word),
        },
      },
      { context: SAVE_CONTEXT },
    )
    this.tellCards(notebaseId, word)
  }

  /** Whether it made one, with this word's note in it. */
  private async openOrMake(word: PageWord, answer: DictionaryAnswer): Promise<boolean> {
    // The word before this one, of any request, may have made it.
    if (this.linked === null) await this.open()
    if (this.linked) return false

    const action = this.readAction()
    const pending = createPendingNotebaseSave(action, [answer], Date.now(), {
      saveSource: "custom_action",
      analyticsSurface: ANALYTICS_SURFACE.WEBSITE,
      origin: toOrigin(word),
      rowIds: [word.id],
    })
    const notebaseConnection = buildNotebaseConnectionFromPending(pending, this.account)
    unlinked = notebaseConnection
    await orpcClient.notebase.create(buildNotebaseCreateInputFromPending(pending), {
      context: SAVE_CONTEXT,
    })
    this.tellCards(pending.notebaseId, word)
    this.madeNotebase = true
    this.place = pending.actionName
    // The next word opens it by this link, as one of another request does.
    await this.store
      .set(
        configFieldsAtomMap.selectionToolbar,
        patchSelectionToolbarAction(
          this.store.get(configFieldsAtomMap.selectionToolbar),
          action.id,
          { notebaseConnection },
        ),
      )
      .then(() => {
        unlinked = null
      })
      .catch((error: unknown) => log.error("Could not link the new Notebase", { error }))
    return true
  }
}

/**
 * Maimemo takes 40 calls a minute, and saving a word is three. All words wait together: after a
 * minute without a call, whatever it counted before is past.
 */
const MAIMEMO_QUIET_MS = 61_000
let maimemoQuietUntil = 0

/** Asks Maimemo again after its minute. Refused then too, it is at the limit it has for hours. */
async function askMaimemo<T extends { ok: true } | { ok: false; error: ConnectedAppError }>(
  ask: () => Promise<T>,
): Promise<T> {
  const askInTurn = async () => {
    while (Date.now() < maimemoQuietUntil) {
      await new Promise((resolve) => setTimeout(resolve, maimemoQuietUntil - Date.now()))
    }
    return await ask()
  }
  const answer = await askInTurn()
  if (answer.ok || answer.error.reason !== "rate_limited") return answer
  maimemoQuietUntil = Date.now() + MAIMEMO_QUIET_MS
  return await askInTurn()
}

class ConnectedAppDestination implements NoteDestination {
  readonly place: string
  readonly madeNotebase = false

  constructor(
    readonly app: ConnectedAppId,
    private readonly action: SelectionToolbarCustomAction,
    private readonly connected: ConnectedAppStates,
  ) {
    this.place = getConnectedAppPlace(action, app)
  }

  readonly holdRoom = async (wanted: number) => wanted
  readonly giveRoomBack = () => {}

  /** Asks the app for what each save needs. */
  async open(): Promise<void> {
    if (this.app === "anki") {
      const answer = await this.send([])
      if (!answer.ok) throw this.toStop(answer.error)
      return
    }
    await readAccount()
    const notepads = await askMaimemo(async () => await sendMessage("listMaimemoNotepads"))
    if (!notepads.ok) throw this.toStop(notepads.error)
    if (!notepads.notepads.some(({ id }) => id === this.action.maimemo?.notepadId)) {
      throw this.toStop({
        kind: "needs_setup",
        reason: "notepad_missing",
        notepadTitle: this.place,
      })
    }
  }

  async save(word: PageWord, answer: DictionaryAnswer): Promise<void> {
    const send = () => this.send([answer], word)
    const result = await (this.app === "maimemo" ? askMaimemo(send) : send())
    // One it has already is as good as saved.
    if (result.ok) return
    const { error } = result
    if (error.kind === "needs_setup") throw this.toStop(error)
    if (error.kind === "unavailable") {
      // Anki is on this computer: not there for one, it is not there for the next.
      throw this.app === "anki" || error.reason === "rate_limited"
        ? this.toStop(error)
        : new Error(error.message ?? error.reason)
    }
    throw error.reason === "permission_denied" ? this.toStop(error) : new AnswerRefused()
  }

  private async send(answers: DictionaryAnswer[], word?: PageWord) {
    return await saveResultsToConnectedApp({
      action: this.action,
      app: this.app,
      connected: this.connected,
      results: answers,
      origin: word && toOrigin(word),
    })
  }

  private toStop(error: ConnectedAppError): SavingStopped {
    return new SavingStopped("blocked", getConnectedAppFailureReason(error), () =>
      showConnectedAppFailedToast(this.app, error, {
        openSettings: () =>
          openConnectedAppErrorSettings(this.app, error, this.action.id, this.connected[this.app]),
      }),
    )
  }
}

/** Where the Dictionary's save button saves. */
export function getDictionaryDestination(
  store: Store,
  action: SelectionToolbarCustomAction,
): { app: SaveDestination; connected: ConnectedAppStates } {
  // Maimemo's connection is the account's, which is asked when it is opened.
  const connected = {
    anki: store.get(configFieldsAtomMap.connectedApps).anki.connected,
    maimemo: true,
  }
  return { app: getEffectiveSaveDestination(connected, action), connected }
}

/** Rejects with what stops every save there, as far as that can be told beforehand. */
export async function openDestination(
  store: Store,
  action: SelectionToolbarCustomAction,
): Promise<NoteDestination> {
  const { app, connected } = getDictionaryDestination(store, action)
  if (app !== "notebase") {
    const destination = new ConnectedAppDestination(app, action, connected)
    await destination.open()
    return destination
  }
  const destination = new NotebaseDestination(store, await readAccount())
  await destination.open().catch((error: unknown) => {
    throw toNotebaseError(error)
  })
  return destination
}

/** The new notes' cards join the review's count, and a new Notebase the list. */
export function refreshNotebaseQueries() {
  void queryClient.invalidateQueries({ queryKey: orpc.notebase.list.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.srs.scheduleStatusStats.key() })
}
