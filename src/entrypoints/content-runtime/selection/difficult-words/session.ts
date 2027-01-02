import type {
  VocabEvent,
  VocabLang,
  VocabLevel,
  VocabProfile,
  VocabWordEventKind,
} from "@read-frog/api-contract"
import type { SelectionSession } from "../selection-toolbar/atoms"
import type { CustomActionRequest } from "@/components/custom-action/atoms"
import type { SaveToNotebaseOutcome } from "@/components/custom-action/use-save-to-notebase"
import type { SelectionPopoverPosition } from "@/components/ui/selection-popover"
import type { DifficultWordsLevelDismissMethod } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type {
  DifficultWordsFrameCommand,
  DifficultWordsFrameEvent,
  FrameActivity,
} from "@/utils/difficult-words/frames"
import type {
  DifficultWordsLayer,
  LayerCheck,
  LayerListener,
  LayerMark,
  OpenedMark,
} from "@/utils/difficult-words/layer"
import type { DifficultWordMark } from "@/utils/difficult-words/scanner"
import type {
  DifficultWordAsk,
  DifficultWordLemmaChange,
  DifficultWordsFailure,
  DifficultWordsThresholdChange,
} from "@/utils/difficult-words/types"
import { ORPCError } from "@orpc/client"
import { VOCAB_WORD_MAX_LENGTH } from "@read-frog/api-contract"
import { toastManager } from "@/components/ui/base-ui/toast"
import { createSelectionToolbarPrecheckError } from "@/components/ui/selection-popover/inline-error"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { trackDifficultWordsLevelEvent } from "@/utils/analytics"
import { peekAnnotationController } from "@/utils/annotate"
import { resolveDifficultWordLookupAction } from "@/utils/custom-actions"
import { DocumentLayer } from "@/utils/difficult-words/layer"
import { getVocabLanguageName } from "@/utils/difficult-words/levels"
import { uuidv7 } from "@/utils/difficult-words/uuid"
import { getEbookReaderBookId } from "@/utils/ebook-section"
import { logInUrl } from "@/utils/error-action"
import { i18n } from "@/utils/i18n"
import { layoutQueries } from "@/utils/layout-calls/queries"
import { sendMessage } from "@/utils/message"
import { getEbookReaderNoteOrigin, getPageNoteOrigin } from "@/utils/note-origin"
import { orpcClient } from "@/utils/orpc/client"
import { DOCUMENT_PAGE_SOURCE } from "@/utils/page-source"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { toLiveRange } from "../utils"
import { CORNER_SWAP_MS } from "./corner"
import { FrameLayer } from "./frame-layer"

const UNDO_MS = 5_000
/**
 * How often the frames marking their own words are looked for, while there
 * are any and the page shows: the reader can leave the book with no word
 * from its sections. A page shown again looks for them at once.
 */
const FRAME_PING_MS = 5_000
/** How many words a page asks the reader about at most, one after another. */
const SPOT_CHECK_AT_MOST = 3
/** A question left alone this long is not going to be answered: the card goes. */
const SPOT_CHECK_IDLE_MS = 30_000

const SIGNED_OUT_TOAST_ID = "difficult-words-signed-out"
const RESTRICTED_TOAST_ID = "difficult-words-restricted"
const LIMIT_TOAST_ID = "difficult-words-limit"
const OFFLINE_TOAST_ID = "difficult-words-offline"
const EMPTY_TOAST_ID = "difficult-words-empty"

export interface DifficultWordCardView {
  mark: LayerMark
  anchor: SelectionPopoverPosition
  /** Remounts the card for each word. */
  key: number
}

/** A word the reader is being asked whether they know. */
export interface SpotCheckView {
  word: DifficultWordAsk
  /** Which of the page's questions it is, from 1, and how many there are. */
  number: number
  total: number
}

export interface DifficultWordsView {
  card: DifficultWordCardView | null
  /** The ✓ over the word the pointer rests on, at its last line. */
  check: LayerCheck | null
  /** The language whose level is being asked. */
  levelLang: VocabLang | null
  /** The spot-check's question now. */
  spotCheck: SpotCheckView | null
  /** Words wait to be asked about: the UI starts once the reader has settled on the page. */
  spotCheckWaiting: boolean
}

/** How the session reaches the frames of the page that mark their own words: the ebook reader's book sections. */
export interface DifficultWordsFramesChannel {
  /** To one frame's layer, or to every frame for an announcement. */
  send: (
    target: { frameId: number; instance: string } | null,
    command: DifficultWordsFrameCommand,
  ) => void
}

export interface DifficultWordsSessionOptions {
  getConfig: () => Config
  /** Where the frames that mark their own words are reached; without it, only the page's own words are marked. */
  frames?: DifficultWordsFramesChannel
  setRequest: (request: CustomActionRequest | null) => void
  /** Annotation mode is on: a click annotates the word instead of opening its card. */
  isAnnotationMode: () => boolean
  annotate: (session: SelectionSession) => boolean
  /** The server will not take this account: marking is switched off. */
  onRestricted: () => void
  /** How many different words are marked changed. */
  onCountChange: (count: number) => void
}

function formatResetTime(resetAt: string | null) {
  const date = resetAt ? new Date(resetAt) : null
  if (!date || Number.isNaN(date.getTime())) return ""
  const sameDay = date.toDateString() === new Date().toDateString()
  return date.toLocaleString(undefined, {
    ...(sameDay ? {} : { month: "numeric", day: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
  })
}

/** Marking needs an account: the notice offers to sign in. */
export function showSignInRequiredNotice() {
  const toastId = toastManager.add({
    id: SIGNED_OUT_TOAST_ID,
    type: "error",
    title: i18n.t("difficultWords.signInRequired"),
    actionProps: {
      children: i18n.t("account.login"),
      onClick: () => {
        toastManager.close(toastId)
        void sendMessage("openPage", { url: logInUrl(), active: true })
      },
    },
  })
}

/** A choice in the level picker could not be saved. */
function showSaveFailedNotice(error: unknown, title: string) {
  if (error instanceof ORPCError && error.code === "UNAUTHORIZED") showSignInRequiredNotice()
  else toastManager.add({ type: "error", title })
}

/** The account is not in the test the feature is open to. */
function showRestrictedNotice() {
  toastManager.add({
    id: RESTRICTED_TOAST_ID,
    type: "error",
    title: i18n.t("difficultWords.restricted"),
  })
}

/** A word to record: a marked one, or one the reader looked up that is not marked. */
type RecordedWord = LayerMark | { lang: VocabLang; word: string }

/** Whether a record can carry `word`: the server takes words up to VOCAB_WORD_MAX_LENGTH. */
function isRecordable(word: string) {
  return word.length > 0 && word.length <= VOCAB_WORD_MAX_LENGTH
}

function wordKey(lang: VocabLang, word: string) {
  return `${lang}\u0000${word.toLowerCase()}`
}

function lemmaKey(lang: VocabLang, lemma: string) {
  return `${lang}\u0000${lemma}`
}

// The pages whose spot-check is over, by every one of their `pageKeys`, kept
// apart from any one session: marking switched off and on again does not ask
// a page twice, nor does coming back to it in a single-page app.
const spotCheckedPages = new Set<string>()

// Counted apart from any one session too: a language picked on a card stays
// picked for its read-aloud key, which a new session must not use again.
let nextReadAloudKey = 0

/**
 * What the page the reader is on is known by. Its address without the
 * fragment, which only says where on it they are. And, where the browser has
 * the Navigation API, its entry in the tab's history: a page that rewrites its
 * address in place as the reader scrolls (`history.replaceState`), as forums
 * and endless lists do, keeps its entry, and another page of a single-page app
 * (`pushState`) has one of its own.
 */
function pageKeys(): string[] {
  const { navigation } = window as Window & {
    navigation?: { currentEntry: { key: string } | null }
  }
  const address = location.href.split("#", 1)[0]!
  const entry = navigation?.currentEntry?.key
  return entry ? [address, `entry:${entry}`] : [address]
}

/**
 * Whether the page the reader is on was asked, by any of its keys. Then it is
 * known by all of them: a page that rewrote its address, then moved to a
 * fragment of it, a new entry, is still the page asked.
 */
function isPageAsked() {
  const keys = pageKeys()
  if (!keys.some((key) => spotCheckedPages.has(key))) return false
  for (const key of keys) spotCheckedPages.add(key)
  return true
}

/**
 * One page's marking while it is on: its layers, which find the paragraphs,
 * paint the marks and watch the pointer over them (see layer.ts), the one
 * card and ✓ over them, the level asked for a new language, and what the
 * reader does with the words, recorded for the server.
 *
 * The page's own document is one layer. The book sections of the readfrog.app
 * ebook reader, frames of the page, are layers of their own: each marks its
 * words in its frame and tells the session, which shows the card and ✓ for
 * them here. A section that goes, as one does when the reader leaves its
 * chapter, takes its marks with it; the session goes on, so what the reader
 * said here holds in the next one.
 *
 * It also runs the page's spot-check. What the reader does with marked words
 * is their own choice of words, which says little about the ones they pass
 * over; so the server picks a few words of the page, marked or not, and the
 * page asks the reader whether they know them: one at a time, the next as
 * each is answered, three at most. Closed or left alone, it is over, and the
 * page asks no more.
 */
export class DifficultWordsSession {
  /** The session marking this page now: an Undo outlives the session it was offered in. */
  private static live: DifficultWordsSession | null = null

  private view: DifficultWordsView = {
    card: null,
    check: null,
    levelLang: null,
    spotCheck: null,
    spotCheckWaiting: false,
  }

  private readonly listeners = new Set<() => void>()
  private readonly activityListeners = new Set<(activity: FrameActivity) => void>()
  /** The page's own words. */
  private readonly page: DocumentLayer
  /** The frames of the page that mark their own words, by frame id and instance. */
  private readonly frames = new Map<string, FrameLayer>()
  private framePingTimer: ReturnType<typeof setInterval> | null = null
  /** The layer the ✓ shows over a word of. */
  private checkLayer: DifficultWordsLayer | null = null
  /** The layer the card's word is in. */
  private cardLayer: DifficultWordsLayer | null = null
  /**
   * The words said known, here or in another tab, by `lemmaKey`: a frame
   * that starts marking later leaves them out too, as the server may not have
   * the records yet.
   */
  private readonly hiddenLemmas = new Map<string, [VocabLang, string]>()
  private readonly dismissedLevels = new Set<VocabLang>()
  /** Languages waiting to be asked their level, while another is. */
  private readonly levelQueue: VocabLang[] = []
  /** When the reader gave a level here, by language. */
  private readonly levelSavedAt = new Map<VocabLang, number>()
  /** Languages the reader said they are not learning, and when it was heard here. */
  private readonly notLearningSince = new Map<VocabLang, number>()
  /** The page's spot-check while it is asked: its words, the one up now and since when, and the page's keys. */
  private spotCheck: {
    words: DifficultWordAsk[]
    at: number
    since: number
    pageKeys: string[]
  } | null = null
  private spotCheckTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * The words the reader did something with here, by `wordKey` of the word as
   * on the page and of its lemma: one just looked up or said known is not
   * asked about.
   */
  private readonly touched = new Set<string>()
  private nextCardKey = 0
  /** Halted for want of an account: looked at again when the reader is back. */
  private signedOut = false
  private disposed = false

  constructor(private readonly options: DifficultWordsSessionOptions) {
    this.page = new DocumentLayer(
      {
        // The reader's own language, whose paragraphs are not judged, is the one the
        // settings have now: a target changed while marking is on counts from the next request.
        judge: (blocks, events) =>
          sendMessage("judgeDifficultWords", {
            own: this.options.getConfig().language.targetCode,
            blocks,
            events,
            ask: this.wantsAsks(),
          }),
        record: (events) => {
          void sendMessage("recordDifficultWordEvents", { events })
        },
        seen: (words) => {
          void sendMessage("recordDifficultWordsSeen", { seen: words })
        },
        ...this.listenerFor<DifficultWordMark>(() => this.page, true),
      },
      // On the ebook reader's page, the words to mark are the book's, in its
      // frames: the reader's own bar, contents and titles are left alone.
      { skipDocument: () => getEbookReaderBookId() !== null },
    )
  }

  /** How many different words are marked, in all the layers. */
  get count() {
    const layers = this.layers()
    if (layers.length === 1) return layers[0]!.markedLemmas().length
    const lemmas = new Set<string>()
    for (const layer of layers) {
      for (const key of layer.markedLemmas()) lemmas.add(key)
    }
    return lemmas.size
  }

  getView = () => this.view

  /**
   * Calls `listener` as the reader reads in the page's frames, the book
   * sections of the ebook reader, where the top window hears nothing: the
   * spot-check waits for the reader to settle.
   */
  subscribeFrameActivity = (listener: (activity: FrameActivity) => void) => {
    this.activityListeners.add(listener)
    return () => {
      this.activityListeners.delete(listener)
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  start() {
    DifficultWordsSession.live = this
    this.page.start()
    document.addEventListener("visibilitychange", this.onVisibilityChange)
    // The frames already showing a book section start marking too.
    this.options.frames?.send(null, { kind: "announce" })
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    document.removeEventListener("visibilitychange", this.onVisibilityChange)
    this.clearSpotCheckTimer()
    // Marking switched off under a question is the question left alone.
    for (const key of this.spotCheck?.pageKeys ?? []) spotCheckedPages.add(key)
    this.spotCheck = null
    const card = this.view.card
    if (card) {
      this.options.setRequest(null)
      this.record(card.mark, "open")
    }
    this.page.dispose()
    for (const frame of this.frames.values()) frame.dispose()
    this.frames.clear()
    this.watchFrames()
    toastManager.close(OFFLINE_TOAST_ID)
    this.listeners.clear()
    this.activityListeners.clear()
    if (DifficultWordsSession.live === this) DifficultWordsSession.live = null
  }

  // ---- what the UI calls

  /** Whether a press landed on a marked word of the page's own. */
  isOverMark = (event: Event) =>
    event instanceof MouseEvent && this.page.markAt(event.clientX, event.clientY) !== null

  closeCard = () => {
    const card = this.view.card
    if (!card) return
    this.options.setRequest(null)
    this.cardLayer = null
    this.setView({ card: null })
    // Opened and closed without "I know it": counts against knowing it. A
    // threshold it moves comes back in the answer, for the pages to judge again.
    this.record(card.mark, "open")
  }

  markCardKnown = () => {
    const card = this.view.card
    if (!card) return
    const layer = this.cardLayer
    this.options.setRequest(null)
    this.cardLayer = null
    this.setView({ card: null })
    this.markKnown(card.mark, layer)
  }

  /**
   * The card for `mark` saved its word, or tried to. Only a save made counts:
   * one that opened a dialog to connect a notebase may never happen.
   */
  onCardSave = (mark: LayerMark, outcome: SaveToNotebaseOutcome) => {
    if (outcome === "saved") this.record(mark, "save")
  }

  markCheckKnown = () => {
    const check = this.view.check
    const layer = this.checkLayer
    if (!check || !layer) return
    this.checkLayer = null
    layer.dropCheck()
    this.setView({ check: null })
    this.markKnown(check.mark, layer)
  }

  checkPointerEnter = () => {
    this.checkLayer?.checkPointerEnter()
  }

  checkPointerLeave = () => {
    this.checkLayer?.checkPointerLeave()
  }

  pickLevel = async (level: VocabLevel) => {
    const lang = this.view.levelLang
    if (!lang) return
    let profile: VocabProfile
    try {
      profile = await orpcClient.vocab.setLevel({ lang, level })
    } catch (error) {
      showSaveFailedNotice(error, i18n.t("difficultWords.level.saveFailed"))
      throw error
    }
    void trackDifficultWordsLevelEvent({
      event: "difficult_words_level_picked",
      properties: { lang },
    })
    // Every page judges the language again with it, this one included.
    void sendMessage("broadcastDifficultWordsLevel", { lang, v: profile.v })
    if (this.disposed) return
    this.levelGiven(lang)
  }

  /**
   * A level in `lang` was saved, here or in another tab: the paragraphs that
   * waited for one are judged, and it is no longer asked for.
   */
  private levelGiven(lang: VocabLang) {
    this.levelSavedAt.set(lang, performance.now())
    this.notLearningSince.delete(lang)
    for (const layer of this.layers()) layer.retryLevel(lang)
    this.levelAnswered(lang)
  }

  /** `lang` is no longer asked about, now or later. */
  private levelAnswered(lang: VocabLang) {
    const queued = this.levelQueue.indexOf(lang)
    if (queued !== -1) this.levelQueue.splice(queued, 1)
    if (this.view.levelLang === lang) this.askNextLevel()
  }

  /** The reader is not learning the language asked about: it is left alone from now on. */
  pickNotLearning = async () => {
    const lang = this.view.levelLang
    if (!lang) return
    await this.saveNotLearning(lang, true)
    void trackDifficultWordsLevelEvent({
      event: "difficult_words_level_dismissed",
      properties: { lang, method: "not_learning" },
    })
    // Marking switched off and on while it was saved: that session may be asking about it.
    const session = this.disposed ? DifficultWordsSession.live : this
    session?.setNotLearning(lang)
    this.offerLearning(lang)
  }

  /**
   * Saves whether the reader is not learning `lang` (`skipped`), and tells the
   * other tabs. Rejects, having told the reader, when it could not be saved.
   */
  private async saveNotLearning(lang: VocabLang, skipped: boolean) {
    try {
      await orpcClient.vocab.setSkipped({ lang, skipped })
    } catch (error) {
      showSaveFailedNotice(error, i18n.t("difficultWords.level.notSaved"))
      throw error
    }
    // The broadcast leaves out the tab it comes from, and this page's cards
    // show the levels too (a layout's vocab.profile function).
    layoutQueries.levelsChanged()
    void sendMessage("broadcastDifficultWordsNotLearning", { lang, skipped })
  }

  /** The reader is not learning `lang`, as said here or in another tab. */
  private setNotLearning(lang: VocabLang) {
    this.notLearningSince.set(lang, performance.now())
    for (const layer of this.layers()) layer.noteNotLearning(lang)
    this.passUnaskable()
    this.levelAnswered(lang)
  }

  /** Offers to take back that the reader is not learning `lang`, which is saved by now. */
  private offerLearning(lang: VocabLang) {
    let pressed = false
    const toastId = toastManager.add({
      title: i18n.t("difficultWords.level.notLearningSaved", [getVocabLanguageName(lang)]),
      timeout: UNDO_MS,
      actionProps: {
        children: i18n.t("difficultWords.undo"),
        onClick: () => {
          if (pressed) return
          pressed = true
          toastManager.close(toastId)
          this.saveNotLearning(lang, false).then(
            () => {
              if (!this.disposed) this.askAgain(lang)
              // Marking switched off and on since: that session asks if the server says to.
              else DifficultWordsSession.live?.setLearning(lang)
            },
            // Still saved as not learning: offered again.
            () => this.offerLearning(lang),
          )
        },
      },
    })
  }

  /** The reader is learning `lang` after all: the server says if it needs a level. */
  private setLearning(lang: VocabLang) {
    this.notLearningSince.delete(lang)
    for (const layer of this.layers()) layer.retryLevel(lang)
  }

  /**
   * Back to the question about `lang` that "not learning" answered, before the
   * one that came up since. Not when it was taken back elsewhere meanwhile, by
   * a level given in the settings, say.
   */
  private askAgain(lang: VocabLang) {
    if (!this.notLearningSince.has(lang)) return
    this.setLearning(lang)
    const current = this.view.levelLang
    this.levelQueue.unshift(lang, ...(current ? [current] : []))
    if (!this.view.spotCheck) this.askNextLevel()
  }

  dismissLevel = () => {
    this.noteLevelDismissed("close")
    const lang = this.view.levelLang
    if (lang) this.dismissedLevels.add(lang)
    this.askNextLevel()
  }

  /**
   * The reader is closing the picker, if one is up. Marking switched off is told here and not
   * by `dispose`, which also runs as the page goes or the server refuses the account.
   */
  noteLevelDismissed(method: DifficultWordsLevelDismissMethod) {
    const lang = this.view.levelLang
    if (!lang) return
    void trackDifficultWordsLevelEvent({
      event: "difficult_words_level_dismissed",
      properties: { lang, method },
    })
  }

  /**
   * The reader has settled on the page: the words waiting are asked about, the
   * first one now. With none to ask here, as on a page already asked that a
   * single-page app came back to, the wait is over: words picked later start
   * it again, to settle on afresh.
   */
  startSpotCheck = () => {
    if (this.disposed) return
    const words =
      this.wantsAsks() && !this.view.levelLang ? this.askable().slice(0, SPOT_CHECK_AT_MOST) : []
    if (words.length === 0) {
      this.setView({ spotCheckWaiting: false })
      return
    }
    this.spotCheck = { words, at: 0, since: 0, pageKeys: pageKeys() }
    this.syncAsking()
    this.showSpotCheck()
  }

  /**
   * The reader said whether they know the word asked. Known, it is unmarked
   * from now on with an Undo, as "I know it" on a marked word does; not
   * known, the answer is only recorded. The next word is asked, if there is
   * one. A press that comes as the word does is no answer (`CORNER_SWAP_MS`).
   */
  answerSpotCheck = (known: boolean) => {
    const check = this.spotCheck
    const word = check?.words[check.at]
    if (!check || !word || performance.now() - check.since < CORNER_SWAP_MS) return
    const { lang, lemma } = word
    const event: VocabEvent = {
      id: uuidv7(),
      lang,
      kind: "answer",
      word: word.word,
      lemma,
      known,
      p: word.p,
      at: new Date().toISOString(),
    }
    if (known) {
      this.hideLemma(lang, lemma)
      void sendMessage("broadcastDifficultWordLemma", { lang, lemma, known: true })
    }
    void sendMessage("recordDifficultWordEvents", { events: [event] })
    if (known) this.offerUndo(word, event, null)
    // Answered, it is not asked again: on to the next one.
    this.touch(lang, word.word, lemma)
  }

  /** The reader closed the question. */
  dismissSpotCheck = () => {
    this.endSpotCheck()
  }

  /** Another tab unmarked a word, or brought it back. */
  applyLemmaChange(change: DifficultWordLemmaChange) {
    if (change.known) {
      this.hideLemma(change.lang, change.lemma)
      this.touch(change.lang, change.lemma)
    } else {
      this.hiddenLemmas.delete(lemmaKey(change.lang, change.lemma))
      for (const layer of this.layers()) layer.showLemma(change.lang, change.lemma)
    }
  }

  /**
   * What the marks go by changed: a threshold, a level, whether the reader is
   * learning a language, or the account.
   */
  applyThresholdChange(change: DifficultWordsThresholdChange) {
    if (change.kind === "versions") {
      for (const layer of this.layers()) layer.noteVersions(change.versions)
    } else if (change.kind === "level") {
      this.levelGiven(change.lang)
      for (const layer of this.layers()) layer.noteLevel(change.lang, change.v)
    } else if (change.kind === "notLearning") {
      if (change.skipped) this.setNotLearning(change.lang)
      else this.setLearning(change.lang)
    } else {
      this.hiddenLemmas.clear()
      this.notLearningSince.clear()
      // Another account: its own first answer says whether it is signed in.
      this.signedOut = false
      for (const layer of this.layers()) layer.resetAccount()
    }
  }

  /**
   * A selection was looked up: a word in a judged paragraph counts against
   * knowing it. The server finds the word's lemma, and drops a selection that
   * is no single word it knows. A selection on the page's own document comes
   * with its place; one the ebook reader relays from a book section comes as
   * text alone, and the section it is selected in says which word it is
   * (`lookedUp`, in `receiveFrameEvent`).
   */
  onSelectionLookup(session: SelectionSession) {
    const snapshot = session.selectionSnapshot
    if (snapshot.textControl) return
    const word = snapshot.text.trim()
    // More than one word, or none.
    if (/\s/u.test(word) || !/\p{L}/u.test(word)) return
    if (snapshot.fromOtherFrame && snapshot.ranges.length === 0) {
      for (const frame of this.frames.values()) frame.lookup(word)
      return
    }
    const rangeSnapshot = snapshot.ranges[0]
    if (!rangeSnapshot || snapshot.ranges.length !== 1) return
    let range: Range
    try {
      range = toLiveRange(rangeSnapshot)
    } catch {
      return
    }
    const looked = this.page.lookup(range, word)
    if (looked) this.record(looked, "lookup")
  }

  // ---- the frames that mark their own words

  /**
   * A frame of the page that marks its own words, a book section of the ebook
   * reader, said something (see utils/difficult-words/frames.ts). A hello
   * starts its marking; anything else from a frame not started is from before.
   */
  receiveFrameEvent(frameId: number, instance: string, event: DifficultWordsFrameEvent) {
    const channel = this.options.frames
    if (this.disposed || !channel) return
    const key = `${frameId}\u0000${instance}`
    const known = this.frames.get(key)
    switch (event.kind) {
      case "hello": {
        if (known) return
        // The frame shows another document now: the last one's marks went with it.
        for (const [otherKey, other] of this.frames) {
          if (other.frameId === frameId) this.dropFrame(otherKey, other)
          // A new section, as the reader turns to the next chapter: the last
          // one most likely went, and could not say so.
          else other.ping()
        }
        const layer: FrameLayer = new FrameLayer(
          frameId,
          instance,
          (command) => channel.send({ frameId, instance }, command),
          this.listenerFor(() => layer, false),
        )
        this.frames.set(key, layer)
        // Signed out, the page asks nothing until the reader is back signed
        // in; nor does a section opened meanwhile.
        layer.begin(this.wantsAsks(), [...this.hiddenLemmas.values()], this.signedOut)
        this.watchFrames()
        return
      }
      case "gone":
        if (known) this.dropFrame(key, known)
        return
      case "toggle":
        return
      case "lookedUp":
        if (known) this.record(event.word, "lookup")
        return
      case "active":
        if (!known) return
        for (const listener of this.activityListeners) {
          listener({
            pointer: event.pointer,
            selecting: event.selecting,
            interacted: event.interacted,
          })
        }
        return
      default:
        known?.receive(event)
    }
  }

  /**
   * A frame went, with its marks: its ✓ goes with them, and the count and the
   * words to ask about change. A card stays: it is about a word the reader
   * read, and records nothing more of the frame.
   */
  private dropFrame(key: string, layer: FrameLayer) {
    this.frames.delete(key)
    this.watchFrames()
    if (this.checkLayer === layer) {
      this.checkLayer = null
      this.setView({ check: null })
    }
    this.options.onCountChange(this.count)
    this.updateSpotCheckWaiting()
  }

  /** Looks for the frames now and then while there are any (see `FRAME_PING_MS`). */
  private watchFrames() {
    const watching = !this.disposed && this.frames.size > 0
    if (watching === (this.framePingTimer !== null)) return
    if (!watching) {
      clearInterval(this.framePingTimer!)
      this.framePingTimer = null
      return
    }
    this.framePingTimer = setInterval(() => {
      // Hidden, the reader leaves no book, and each ping would keep the
      // background awake for nothing.
      if (document.visibilityState !== "visible") return
      for (const frame of this.frames.values()) frame.ping()
    }, FRAME_PING_MS)
  }

  private layers(): DifficultWordsLayer[] {
    return [this.page, ...this.frames.values()]
  }

  /** The layer the reader most likely reads in: the book section that came last, or the page's own. */
  private newestLayer(): DifficultWordsLayer {
    let newest: DifficultWordsLayer = this.page
    for (const frame of this.frames.values()) newest = frame
    return newest
  }

  /** What `layer` tells the session; `isPage`, for the page's own words. */
  private listenerFor<M extends LayerMark>(
    layer: () => DifficultWordsLayer,
    isPage: boolean,
  ): LayerListener<M> {
    return {
      onNeedsLevel: (langs, sentAt) => this.askLevel(langs, sentAt),
      onFailure: (failure) => this.showFailure(failure),
      onRecovered: () => toastManager.close(OFFLINE_TOAST_ID),
      onMarksChange: () => this.options.onCountChange(this.count),
      // A book section with nothing to read, a cover or a picture, is no news.
      onEmpty: () => {
        if (!isPage) return
        toastManager.add({
          id: EMPTY_TOAST_ID,
          type: "info",
          title: i18n.t("difficultWords.empty"),
        })
      },
      onAsks: () => this.updateSpotCheckWaiting(),
      onCheck: (check) => this.onLayerCheck(layer(), check),
      onOpen: (opened) => this.open(layer(), opened),
    }
  }

  /** A layer shows a ✓ or takes its own away. The pointer is in one place: another layer's goes. */
  private onLayerCheck(layer: DifficultWordsLayer, check: LayerCheck | null) {
    if (!check) {
      if (this.checkLayer !== layer) return
      this.checkLayer = null
      this.setView({ check: null })
      return
    }
    if (this.checkLayer && this.checkLayer !== layer) this.checkLayer.dropCheck()
    this.checkLayer = layer
    this.setView({ check })
  }

  // ---- marking a word known

  /**
   * Unmarks a word known, in every layer, and closes its card if one is open,
   * a pinned one included: the reader said it already, so its closing is no
   * "open".
   */
  private hideLemma(lang: VocabLang, lemma: string) {
    this.hiddenLemmas.set(lemmaKey(lang, lemma), [lang, lemma])
    for (const layer of this.layers()) layer.hideLemma(lang, lemma)
    const card = this.view.card
    if (card?.mark.lang === lang && card.mark.lemma === lemma) {
      this.options.setRequest(null)
      this.cardLayer = null
      this.setView({ card: null })
    }
  }

  /**
   * Only records: a threshold the record moves comes back in the answer, and
   * the pages judge again what it makes stale. `layer`: the one it is marked in.
   */
  private markKnown(mark: LayerMark, layer: DifficultWordsLayer | null) {
    layer?.noteSeen(mark)
    const event = this.event(mark, "known")
    this.hideLemma(mark.lang, mark.lemma)
    void sendMessage("broadcastDifficultWordLemma", {
      lang: mark.lang,
      lemma: mark.lemma,
      known: true,
    })
    if (event) void sendMessage("recordDifficultWordEvents", { events: [event] })
    this.offerUndo(mark, event, layer)
  }

  /**
   * Offers to take back a word just said known, with the record that said so.
   * `layer`: the one the word was said known in, if it was a marked word.
   */
  private offerUndo(
    word: { lang: VocabLang; lemma: string },
    event: VocabEvent | null,
    layer: DifficultWordsLayer | null,
  ) {
    const { lang, lemma } = word
    const toastId = toastManager.add({
      title: i18n.t("difficultWords.markedKnown"),
      timeout: UNDO_MS,
      actionProps: {
        children: i18n.t("difficultWords.undo"),
        onClick: () => {
          toastManager.close(toastId)
          void sendMessage("broadcastDifficultWordLemma", { lang, lemma, known: false })
          const undo: VocabEvent | null = event && {
            id: uuidv7(),
            lang: event.lang,
            kind: "undo",
            target: event.id,
            at: new Date().toISOString(),
          }
          if (!this.disposed) {
            this.takeBack(lang, lemma, undo, false, layer)
            return
          }
          // Marking switched off and on since: the session now never had the word.
          const live = DifficultWordsSession.live
          if (!live) {
            if (undo) void sendMessage("recordDifficultWordEvents", { events: [undo] })
            return
          }
          live.takeBack(lang, lemma, undo, true, layer)
        },
      },
    })
  }

  /**
   * Marks a word again after an undone "I know it", where the answers had it,
   * and judges again with the undo the paragraphs whose answers came after the
   * record. In the layer it was said known in, those are the ones sent since.
   * `judgeAgain`, when this session never had the word, or with the layer gone
   * (the book section it was in), they are all of them on screen, in the layer
   * the reader most likely reads in. The other layers only mark it again.
   */
  private takeBack(
    lang: VocabLang,
    lemma: string,
    undo: VocabEvent | null,
    judgeAgain: boolean,
    origin: DifficultWordsLayer | null,
  ) {
    const events = undo ? [undo] : []
    this.hiddenLemmas.delete(lemmaKey(lang, lemma))
    const layers = this.layers()
    const sinceHidden = !judgeAgain && (origin === null || layers.includes(origin))
    const carrier = (sinceHidden && origin) || this.newestLayer()
    for (const layer of layers) {
      if (layer !== carrier) layer.showLemma(lang, lemma)
    }
    if (sinceHidden) {
      carrier.showLemma(lang, lemma, events)
      return
    }
    carrier.showLemma(lang, lemma)
    if (undo) carrier.refreshVisible(events)
  }

  // ---- the spot-check

  /**
   * Whether the server is to pick words to ask about: until this page's
   * spot-check starts, and never once it is over.
   */
  private wantsAsks() {
    return this.spotCheck === null && !isPageAsked()
  }

  /** Tells the frames whether their requests ask the server to pick words, as the page's own do. */
  private syncAsking() {
    if (this.frames.size === 0) return
    const asking = this.wantsAsks()
    for (const frame of this.frames.values()) frame.setAsking(asking)
  }

  private isAskable({ lang, word, lemma }: DifficultWordAsk) {
    return (
      !this.notLearningSince.has(lang) &&
      !this.touched.has(wordKey(lang, word)) &&
      !this.touched.has(wordKey(lang, lemma))
    )
  }

  /**
   * The reader did something with a word, given as on the page, as its lemma
   * or both: it is not asked about, and a question about it gives way to the
   * next one.
   */
  private touch(lang: VocabLang, ...words: string[]) {
    for (const word of words) this.touched.add(wordKey(lang, word))
    this.passUnaskable()
  }

  /** A question about a word not to be asked about any more gives way to the next one. */
  private passUnaskable() {
    const check = this.spotCheck
    if (!check || this.isAskable(check.words[check.at]!)) return
    do {
      check.at += 1
    } while (check.at < check.words.length && !this.isAskable(check.words[check.at]!))
    if (check.at < check.words.length) this.showSpotCheck()
    else this.endSpotCheck()
  }

  /** The words picked that can be asked about now, from every layer, each once. */
  private askable() {
    const words = new Map<string, DifficultWordAsk>()
    for (const layer of this.layers()) {
      for (const word of layer.asks()) {
        const key = lemmaKey(word.lang, word.lemma)
        if (!words.has(key) && this.isAskable(word)) words.set(key, word)
      }
    }
    return [...words.values()]
  }

  /** Whether words wait to be asked about, as an answer, a level asked or one given may change. */
  private updateSpotCheckWaiting() {
    const waiting =
      !this.disposed && this.wantsAsks() && !this.view.levelLang && this.askable().length > 0
    if (waiting !== this.view.spotCheckWaiting) this.setView({ spotCheckWaiting: waiting })
    this.syncAsking()
  }

  private showSpotCheck() {
    const check = this.spotCheck!
    const { words, at } = check
    check.since = performance.now()
    this.setView({
      spotCheck: { word: words[at]!, number: at + 1, total: words.length },
      spotCheckWaiting: false,
    })
    this.restartSpotCheckTimer()
  }

  /** Counts a question's time from now, and only while the reader can see it. */
  private restartSpotCheckTimer() {
    this.clearSpotCheckTimer()
    if (document.visibilityState !== "visible") return
    this.spotCheckTimer = setTimeout(() => {
      this.spotCheckTimer = null
      this.endSpotCheck()
    }, SPOT_CHECK_IDLE_MS)
  }

  private clearSpotCheckTimer() {
    if (this.spotCheckTimer) clearTimeout(this.spotCheckTimer)
    this.spotCheckTimer = null
  }

  /** Answered through, closed or left alone: the page's spot-check is over, and it asks no more. */
  private endSpotCheck() {
    const check = this.spotCheck
    if (!check) return
    this.clearSpotCheckTimer()
    for (const key of check.pageKeys) spotCheckedPages.add(key)
    this.spotCheck = null
    this.setView({ spotCheck: null })
    this.syncAsking()
    // A language's level waited for the corner the card had.
    if (this.levelQueue.length > 0) this.askNextLevel()
  }

  // ---- records

  /**
   * A record of what the reader did with a word. A marked word's carries the
   * lemma it was marked under and the version that marked it (`hl`), so the
   * server stores it under that lemma and counts it with the words seen.
   */
  private event(word: RecordedWord, kind: VocabWordEventKind): VocabEvent | null {
    this.touch(word.lang, word.word, ...("lemma" in word ? [word.lemma] : []))
    if (!isRecordable(word.word)) return null
    return {
      id: uuidv7(),
      lang: word.lang,
      kind,
      word: word.word,
      ...("lemma" in word && { hl: word.v }),
      ...("lemma" in word && isRecordable(word.lemma) && { lemma: word.lemma }),
      at: new Date().toISOString(),
    }
  }

  private record(word: RecordedWord, kind: VocabWordEventKind) {
    const event = this.event(word, kind)
    if (event) void sendMessage("recordDifficultWordEvents", { events: [event] })
  }

  // ---- notices

  /** `langs` have no level yet, as a request sent at `sentAt` found. */
  private askLevel(langs: VocabLang[], sentAt: number) {
    for (const lang of langs) {
      const savedAt = this.levelSavedAt.get(lang)
      if (savedAt !== undefined && sentAt < savedAt) {
        // Judged before the level given here was saved: judged again with it.
        for (const layer of this.layers()) layer.retryLevel(lang)
        continue
      }
      const notLearningSince = this.notLearningSince.get(lang)
      // Judged before the reader said they are not learning it.
      if (notLearningSince !== undefined && sentAt < notLearningSince) continue
      this.notLearningSince.delete(lang)
      if (this.dismissedLevels.has(lang) || this.view.levelLang === lang) continue
      if (!this.levelQueue.includes(lang)) this.levelQueue.push(lang)
    }
    // The picker shows where a spot-check's question does: it waits for one to be over.
    if (!this.view.levelLang && !this.view.spotCheck && this.levelQueue.length > 0) {
      this.askNextLevel()
    }
  }

  /** Asks the next language waiting, or closes the picker. */
  private askNextLevel() {
    const lang = this.levelQueue.shift() ?? null
    this.setView({ levelLang: lang })
    if (lang) {
      void trackDifficultWordsLevelEvent({
        event: "difficult_words_level_shown",
        properties: { lang },
      })
    }
    this.updateSpotCheckWaiting()
  }

  private showFailure(failure: DifficultWordsFailure) {
    switch (failure.kind) {
      case "signedOut":
        this.signedOut = true
        showSignInRequiredNotice()
        break
      case "restricted":
        showRestrictedNotice()
        this.options.onRestricted()
        break
      case "dailyLimit":
        toastManager.add({
          id: LIMIT_TOAST_ID,
          type: "warning",
          title: i18n.t("difficultWords.dailyLimit", [formatResetTime(failure.resetAt)]),
        })
        break
      case "offline":
        toastManager.add({
          id: OFFLINE_TOAST_ID,
          type: "warning",
          title: i18n.t("difficultWords.offline"),
          timeout: 0,
        })
        break
      case "rateLimited":
      case "error":
      default:
        // Waited out, or not the reader's to fix: the scanner carries on.
        break
    }
  }

  // The sign-in notice opens another tab: coming back from it, marking
  // carries on if the reader signed in there.
  private onVisibilityChange = () => {
    if (this.view.spotCheck) this.restartSpotCheckTimer()
    if (document.visibilityState !== "visible") return
    // A section that went while the page was hidden is found gone now.
    for (const frame of this.frames.values()) frame.ping()
    if (!this.signedOut) return
    void sendMessage("getDifficultWordsSignedIn", undefined)
      .then((signedIn) => {
        if (this.disposed || !this.signedOut || !signedIn) return
        this.signedOut = false
        toastManager.close(SIGNED_OUT_TOAST_ID)
        for (const layer of this.layers()) layer.resume()
      })
      .catch(() => {})
  }

  // ---- the card

  /** A marked word was clicked in `layer`: its card opens (or, in annotation mode, it is annotated). */
  private open(layer: DifficultWordsLayer, { mark, anchor, paragraph, range }: OpenedMark) {
    layer.noteSeen(mark)
    // Its card says what it means: asked about after, the answer would be the card's.
    this.touch(mark.lang, mark.word, mark.lemma)

    // Only a word of the page's own document can be annotated: a book
    // section's words are in its frame.
    if (range && this.options.isAnnotationMode()) {
      // The same tap brings out its ×, which annotating it again would take away.
      if (isPhoneOrTabletBrowser() && peekAnnotationController()?.isAnnotated(range)) return
      const session: SelectionSession = {
        id: -1,
        createdAt: Date.now(),
        selectionSnapshot: {
          text: mark.word,
          ranges: [
            {
              startContainer: range.startContainer,
              startOffset: range.startOffset,
              endContainer: range.endContainer,
              endOffset: range.endOffset,
            },
          ],
        },
        contextSnapshot: { text: paragraph, paragraphs: [] },
        noteOrigin: getPageNoteOrigin(),
      }
      if (this.options.annotate(session)) this.record(mark, "open")
      return
    }

    const action = resolveDifficultWordLookupAction(this.options.getConfig())
    if (action.enabled === false) {
      toastManager.add({
        type: "error",
        title: createSelectionToolbarPrecheckError("customAction", "actionUnavailable").description,
      })
      return
    }

    // Another word's card gives way to this one: that word was opened and closed.
    const previous = this.view.card
    if (previous && previous.mark !== mark) this.record(previous.mark, "open")

    this.nextCardKey += 1
    // A word of a book section is saved as from the book open in the reader.
    const noteOrigin =
      (layer === this.page ? null : getEbookReaderNoteOrigin()) ?? getPageNoteOrigin()
    this.options.setRequest({
      actionId: action.id,
      selectionText: mark.word,
      cleanSelection: mark.word,
      contextText: paragraph,
      page: DOCUMENT_PAGE_SOURCE,
      surface: ANALYTICS_SURFACE.DIFFICULT_WORDS,
      sessionKey: this.nextCardKey,
      rerunNonce: 0,
      noteOrigin,
      readAloud: {
        key: `difficult-word:${++nextReadAloudKey}`,
        text: mark.word,
        // The language the word was marked as a difficult word of.
        origin: { language: mark.lang, paragraph },
      },
    })
    this.cardLayer = layer
    this.setView({ card: { mark, anchor, key: this.nextCardKey } })
  }

  // ---- state

  private setView(next: Partial<DifficultWordsView>) {
    this.view = { ...this.view, ...next }
    this.notify()
  }

  private notify() {
    for (const listener of this.listeners) listener()
  }
}
