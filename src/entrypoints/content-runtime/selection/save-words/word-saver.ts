import type { PageSaveWordsState, PageWord } from "@read-frog/definitions"
import type { useStore } from "jotai"
import type { NoteDestination } from "./destinations"
import type { Dictionary, DictionaryAnswer } from "./dictionary"
import type { AnalyticsFailureReason } from "@/types/analytics"
import { toastManager } from "@/components/ui/base-ui/toast"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { isExtensionContextInvalidatedError } from "@/utils/error/extension-context"
import { i18n } from "@/utils/i18n"
import { createLimiter } from "@/utils/limiter"
import { createLogger } from "@/utils/logging/logger"
import { trackNoteSaveCompleted, trackNoteSaveRequested } from "@/utils/note-save/analytics"
import { getDictionaryDestination, openDestination, refreshNotebaseQueries } from "./destinations"
import { openDictionary } from "./dictionary"
import { AnswerRefused, SavingStopped } from "./stop"

const log = createLogger("save-words/word-saver")

/** Words at once, of all requests together. */
const MAX_WORDS_IN_HAND = 3
const limit = createLimiter(MAX_WORDS_IN_HAND)

export type SaveWordsState = Omit<PageSaveWordsState, "requestId">

/** What stops the rest where nothing better is known: the server could not be asked, say. */
function toStop(error: unknown): SavingStopped {
  if (error instanceof SavingStopped) return error
  log.warn("Could not save the page's words", { error })
  const message = error instanceof Error ? error.message : undefined
  return new SavingStopped("blocked", classifyFailureReason(error), () =>
    toastManager.add({
      type: "error",
      title: i18n.t("action.saveToNotebaseFailed"),
      description: isExtensionContextInvalidatedError(error)
        ? i18n.t("translation.extensionContextInvalidated")
        : message,
    }),
  )
}

/**
 * Saves the words a page of readfrog.app sends as the reader's own use of the Dictionary would:
 * looked up in their sentences, and saved where it saves. Nothing shows but a toast for what the
 * page can't tell the reader itself.
 */
export class WordSaver {
  /**
   * By the words' ids, those on their way too. Kept so that a word whose note could not be saved
   * is not paid for twice, as long as it would be looked up the same way.
   */
  private readonly answers = new Map<string, { key: string; answer: Promise<DictionaryAnswer> }>()

  constructor(private readonly store: ReturnType<typeof useStore>) {}

  /** `onState` gets the state at once, after each word, and when it has ended. */
  async save(words: readonly PageWord[], onState: (state: SaveWordsState) => void): Promise<void> {
    const saved: string[] = []
    const failed: string[] = []
    let destination: NoteDestination | undefined
    let stop: SavingStopped | undefined
    let failureReason: AnalyticsFailureReason | undefined
    const tell = (status: PageSaveWordsState["status"]) =>
      onState({
        status,
        saved: [...saved],
        failed: [...failed],
        ...(destination?.place && { place: { app: destination.app, name: destination.place } }),
      })

    tell("saving")
    const tracked = {
      surface: ANALYTICS_SURFACE.WEBSITE,
      saveSource: "custom_action",
      destination: getDictionaryDestination(
        this.store,
        getBuiltInDictionaryAction(this.store.get(configFieldsAtomMap.selectionToolbar)),
      ).app,
    } as const
    const startedAt = Date.now()
    trackNoteSaveRequested({ ...tracked, noteCount: words.length, editedNoteCount: 0 })

    const saveOne = async (word: PageWord, dictionary: Dictionary, to: NoteDestination) => {
      try {
        await to.save(word, await this.lookUp(word, dictionary))
        saved.push(word.id)
      } catch (error) {
        if (error instanceof SavingStopped) {
          stop ??= error
          return
        }
        if (error instanceof AnswerRefused) this.answers.delete(word.id)
        failureReason = error instanceof AnswerRefused ? error.reason : classifyFailureReason(error)
        failed.push(word.id)
      }
      tell("saving")
    }

    try {
      const dictionary = await openDictionary(this.store)
      const to = await openDestination(this.store, dictionary.action)
      destination = to
      if (to.place) tell("saving")
      const rest = [...words]
      while (rest.length > 0) {
        const room = await to.holdRoom(rest.length)
        if (room === 0) {
          // A note that is in needs no room, and a word looked up before may
          // have one: saved, with the answer to that lost. Saving it again
          // costs no lookup, and the Notebase says whether it is there.
          const lookedUp = rest.filter((word) => this.hasAnswer(word, dictionary))
          if (lookedUp.length === 0) throw new SavingStopped("noteLimit", "note_limit")
          for (const word of lookedUp) {
            rest.splice(rest.indexOf(word), 1)
            if (!stop) await limit(async () => await saveOne(word, dictionary, to))
          }
          if (stop) throw stop
          continue
        }
        const batch = rest.splice(0, room)
        // No more than three of a request wait at the limit, so that a word the reader saves
        // while a long list is on its way comes soon.
        const work = async () => {
          for (;;) {
            const word = stop ? undefined : batch.shift()
            if (!word) return
            await limit(async () => {
              if (!stop) await saveOne(word, dictionary, to)
            })
            to.giveRoomBack()
          }
        }
        await Promise.all(Array.from({ length: MAX_WORDS_IN_HAND }, work))
        for (const _word of batch) to.giveRoomBack()
        if (stop) throw stop
      }
    } catch (error) {
      stop = toStop(error)
    }

    if (stop) failureReason = stop.reason
    trackNoteSaveCompleted({
      ...tracked,
      noteCount: saved.length || words.length,
      isGuide: false,
      path: destination?.madeNotebase ? "create_notebase" : "direct",
      startedAt,
      ...(saved.length === 0 && { failureReason: failureReason ?? "unknown" }),
    })
    if (saved.length > 0 && tracked.destination === "notebase") refreshNotebaseQueries()
    stop?.tell?.()
    tell(stop?.status ?? "done")
  }

  private hasAnswer(word: PageWord, dictionary: Dictionary): boolean {
    return this.answers.get(word.id)?.key === dictionary.prepareLookUp(word).key
  }

  private lookUp(word: PageWord, dictionary: Dictionary): Promise<DictionaryAnswer> {
    const { key, run } = dictionary.prepareLookUp(word)
    const known = this.answers.get(word.id)
    if (known?.key === key) return known.answer
    const kept = { key, answer: run() }
    this.answers.set(word.id, kept)
    kept.answer.catch(() => {
      if (this.answers.get(word.id) === kept) this.answers.delete(word.id)
    })
    return kept.answer
  }
}
