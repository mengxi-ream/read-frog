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
import type { Config } from "@/types/config/config"
import type { DifficultWordMark } from "@/utils/difficult-words/scanner"
import type {
  DifficultWordLemmaChange,
  DifficultWordsFailure,
  DifficultWordsThresholdChange,
} from "@/utils/difficult-words/types"
import { VOCAB_WORD_MAX_LENGTH } from "@read-frog/api-contract"
import { toastManager } from "@/components/ui/base-ui/toast"
import { createSelectionToolbarPrecheckError } from "@/components/ui/selection-popover/inline-error"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { resolveDifficultWordLookupAction } from "@/utils/custom-actions"
import { DifficultWordsScanner } from "@/utils/difficult-words/scanner"
import { DIFFICULT_WORD_HOVER_ATTRIBUTE } from "@/utils/difficult-words/styles"
import { uuidv7 } from "@/utils/difficult-words/uuid"
import { logInUrl } from "@/utils/error-action"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { getWebPageNoteOrigin } from "@/utils/note-origin"
import { orpcClient } from "@/utils/orpc/client"
import { toLiveRange } from "../utils"

/** How long the pointer rests on a word before its ✓ shows, and stays after leaving. */
const CHECK_DELAY_MS = 300
/** How long a click waits for a second one, which selects the word instead. */
const OPEN_DELAY_MS = 300
/** Further than this between press and release, the click was a drag. */
const CLICK_SLOP_PX = 4
const UNDO_MS = 5_000
/** Where a click goes to the page as it would without the marks: on a control, native or by its role. */
const PASS_THROUGH_SELECTOR = [
  "a",
  "button",
  "input",
  "label",
  "summary",
  // An editor; a read-only view of one (contenteditable="false") is prose.
  '[contenteditable]:not([contenteditable="false"])',
  ...[
    "button",
    "link",
    "checkbox",
    "radio",
    "switch",
    "tab",
    "option",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "treeitem",
  ].map((role) => `[role=${role}]`),
].join(", ")

const SIGNED_OUT_TOAST_ID = "difficult-words-signed-out"
const RESTRICTED_TOAST_ID = "difficult-words-restricted"
const LIMIT_TOAST_ID = "difficult-words-limit"
const OFFLINE_TOAST_ID = "difficult-words-offline"
const EMPTY_TOAST_ID = "difficult-words-empty"

export interface DifficultWordCardView {
  mark: DifficultWordMark
  anchor: SelectionPopoverPosition
  /** Remounts the card for each word. */
  key: number
}

export interface DifficultWordsView {
  card: DifficultWordCardView | null
  /** The ✓ over the word the pointer rests on, at its last line. */
  check: { mark: DifficultWordMark; rect: { right: number; top: number } } | null
  /** The language whose level is being asked. */
  levelLang: VocabLang | null
}

export interface DifficultWordsSessionOptions {
  getConfig: () => Config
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

/** The account is not in the test the feature is open to. */
export function showRestrictedNotice() {
  toastManager.add({
    id: RESTRICTED_TOAST_ID,
    type: "error",
    title: i18n.t("difficultWords.restricted"),
  })
}

/** A word to record: a marked one, or one the reader looked up that is not marked. */
type RecordedWord = DifficultWordMark | { lang: VocabLang; word: string }

/** The last line a range is on, in viewport px. */
function lastLineRect(range: Range): DOMRect {
  const rects = range.getClientRects()
  return rects[rects.length - 1] ?? range.getBoundingClientRect()
}

/** Whether a record can carry `word`: the server takes words up to VOCAB_WORD_MAX_LENGTH. */
function isRecordable(word: string) {
  return word.length > 0 && word.length <= VOCAB_WORD_MAX_LENGTH
}

/**
 * One page's marking while it is on: the scanner, the pointer over the marks,
 * a marked word's card and ✓, the level asked for a new language, and what
 * the reader does with the words, recorded for the server.
 */
export class DifficultWordsSession {
  /** The session marking this page now: an Undo outlives the session it was offered in. */
  private static live: DifficultWordsSession | null = null

  private view: DifficultWordsView = { card: null, check: null, levelLang: null }
  private readonly listeners = new Set<() => void>()
  private readonly scanner: DifficultWordsScanner
  private readonly dismissedLevels = new Set<VocabLang>()
  /** Languages waiting to be asked their level, while another is. */
  private readonly levelQueue: VocabLang[] = []
  /** When the reader gave a level here, by language. */
  private readonly levelSavedAt = new Map<VocabLang, number>()
  private pointer: { x: number; y: number } | null = null
  private frame = 0
  private hovered: DifficultWordMark | null = null
  /** The paragraph wearing the pointer cursor. */
  private hoveredBlock: Element | null = null
  private overCheck = false
  private showCheckTimer: ReturnType<typeof setTimeout> | null = null
  private hideCheckTimer: ReturnType<typeof setTimeout> | null = null
  private openTimer: ReturnType<typeof setTimeout> | null = null
  private down: { x: number; y: number } | null = null
  private nextCardKey = 0
  /** Halted for want of an account: looked at again when the reader is back. */
  private signedOut = false
  private disposed = false

  constructor(private readonly options: DifficultWordsSessionOptions) {
    this.scanner = new DifficultWordsScanner({
      // The reader's own language, whose paragraphs are not judged, is the one the
      // settings have now: a target changed while marking is on counts from the next request.
      judge: (blocks, events) =>
        sendMessage("judgeDifficultWords", {
          own: this.options.getConfig().language.targetCode,
          blocks,
          events,
        }),
      record: (events) => {
        void sendMessage("recordDifficultWordEvents", { events })
      },
      onNeedsLevel: (langs, sentAt) => this.askLevel(langs, sentAt),
      onFailure: (failure) => this.showFailure(failure),
      onRecovered: () => toastManager.close(OFFLINE_TOAST_ID),
      onMarksChange: () => this.options.onCountChange(this.scanner.count),
      seen: (words) => {
        void sendMessage("recordDifficultWordsSeen", { seen: words })
      },
      onEmpty: () => {
        toastManager.add({
          id: EMPTY_TOAST_ID,
          type: "info",
          title: i18n.t("difficultWords.empty"),
        })
      },
    })
  }

  get count() {
    return this.scanner.count
  }

  getView = () => this.view

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  start() {
    DifficultWordsSession.live = this
    this.scanner.start()
    window.addEventListener("pointermove", this.onPointerMove, { capture: true, passive: true })
    window.addEventListener("pointerdown", this.onPointerDown, { capture: true, passive: true })
    window.addEventListener("click", this.onClick, true)
    window.addEventListener("scroll", this.onScroll, { capture: true, passive: true })
    document.addEventListener("visibilitychange", this.onVisibilityChange)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    window.removeEventListener("pointermove", this.onPointerMove, true)
    window.removeEventListener("pointerdown", this.onPointerDown, true)
    window.removeEventListener("click", this.onClick, true)
    window.removeEventListener("scroll", this.onScroll, true)
    document.removeEventListener("visibilitychange", this.onVisibilityChange)
    if (this.frame) cancelAnimationFrame(this.frame)
    for (const timer of [this.showCheckTimer, this.hideCheckTimer, this.openTimer]) {
      if (timer) clearTimeout(timer)
    }
    this.hoveredBlock?.removeAttribute(DIFFICULT_WORD_HOVER_ATTRIBUTE)
    this.hoveredBlock = null
    const card = this.view.card
    if (card) {
      this.options.setRequest(null)
      this.record(card.mark, "open")
    }
    this.scanner.dispose()
    toastManager.close(OFFLINE_TOAST_ID)
    this.listeners.clear()
    if (DifficultWordsSession.live === this) DifficultWordsSession.live = null
  }

  // ---- what the UI calls

  /** Whether a press landed on a marked word. */
  isOverMark = (event: Event) =>
    event instanceof MouseEvent && this.scanner.markAt(event.clientX, event.clientY) !== null

  closeCard = () => {
    const card = this.view.card
    if (!card) return
    this.options.setRequest(null)
    this.setView({ card: null })
    // Opened and closed without "I know it": counts against knowing it. A
    // threshold it moves comes back in the answer, for the pages to judge again.
    this.record(card.mark, "open")
  }

  markCardKnown = () => {
    const card = this.view.card
    if (!card) return
    this.options.setRequest(null)
    this.setView({ card: null })
    this.markKnown(card.mark)
  }

  /**
   * The card for `mark` saved its word, or tried to. Only a save made counts:
   * one that opened a dialog to connect a notebase may never happen.
   */
  onCardSave = (mark: DifficultWordMark, outcome: SaveToNotebaseOutcome) => {
    if (outcome === "saved") this.record(mark, "save")
  }

  markCheckKnown = () => {
    const check = this.view.check
    if (!check) return
    this.setView({ check: null })
    this.markKnown(check.mark)
  }

  checkPointerEnter = () => {
    this.overCheck = true
    this.clearTimer("hideCheckTimer")
  }

  checkPointerLeave = () => {
    this.overCheck = false
    if (!this.hovered) this.hideCheckSoon()
  }

  pickLevel = async (level: VocabLevel) => {
    const lang = this.view.levelLang
    if (!lang) return
    let profile: VocabProfile
    try {
      profile = await orpcClient.vocab.setLevel({ lang, level })
    } catch (error) {
      toastManager.add({ type: "error", title: i18n.t("difficultWords.level.saveFailed") })
      throw error
    }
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
    this.scanner.retryLevel(lang)
    const queued = this.levelQueue.indexOf(lang)
    if (queued !== -1) this.levelQueue.splice(queued, 1)
    if (this.view.levelLang === lang) this.askNextLevel()
  }

  dismissLevel = () => {
    const lang = this.view.levelLang
    if (lang) this.dismissedLevels.add(lang)
    this.askNextLevel()
  }

  /** Another tab unmarked a word, or brought it back. */
  applyLemmaChange(change: DifficultWordLemmaChange) {
    if (change.known) this.hideLemma(change.lang, change.lemma)
    else this.scanner.showLemma(change.lang, change.lemma)
  }

  /** The reader's threshold changed, as a request, a level or the account did. */
  applyThresholdChange(change: DifficultWordsThresholdChange) {
    if (change.kind === "versions") {
      this.scanner.noteVersions(change.versions)
    } else if (change.kind === "level") {
      this.levelGiven(change.lang)
      this.scanner.noteLevel(change.lang, change.v)
    } else {
      this.scanner.resetAccount()
    }
  }

  /**
   * A selection was looked up: a word in a judged paragraph counts against
   * knowing it. The server finds the word's lemma, and drops a selection that
   * is no single word it knows.
   */
  onSelectionLookup(session: SelectionSession) {
    const snapshot = session.selectionSnapshot
    const rangeSnapshot = snapshot.ranges[0]
    if (!rangeSnapshot || snapshot.ranges.length !== 1 || snapshot.textControl) return
    const word = snapshot.text.trim()
    // More than one word, or none.
    if (/\s/u.test(word) || !/\p{L}/u.test(word)) return
    let range: Range
    try {
      range = toLiveRange(rangeSnapshot)
    } catch {
      return
    }
    const mark = this.scanner.markForSelection(range, word)
    if (mark) {
      this.scanner.noteSeen(mark)
      this.record(mark, "lookup")
      return
    }
    const lang = this.scanner.languageAt(range.startContainer)
    if (lang) this.record({ lang, word }, "lookup")
  }

  // ---- marking a word known

  /**
   * Unmarks a word known, and closes its card if one is open, a pinned one
   * included: the reader said it already, so its closing is no "open".
   */
  private hideLemma(lang: VocabLang, lemma: string) {
    this.scanner.hideLemma(lang, lemma)
    const card = this.view.card
    if (card?.mark.lang === lang && card.mark.lemma === lemma) {
      this.options.setRequest(null)
      this.setView({ card: null })
    }
  }

  /**
   * Only records: a threshold the record moves comes back in the answer, and
   * the pages judge again what it makes stale.
   */
  private markKnown(mark: DifficultWordMark) {
    this.scanner.noteSeen(mark)
    const event = this.event(mark, "known")
    this.hideLemma(mark.lang, mark.lemma)
    void sendMessage("broadcastDifficultWordLemma", {
      lang: mark.lang,
      lemma: mark.lemma,
      known: true,
    })
    if (event) void sendMessage("recordDifficultWordEvents", { events: [event] })

    const toastId = toastManager.add({
      title: i18n.t("difficultWords.markedKnown"),
      timeout: UNDO_MS,
      actionProps: {
        children: i18n.t("difficultWords.undo"),
        onClick: () => {
          toastManager.close(toastId)
          void sendMessage("broadcastDifficultWordLemma", {
            lang: mark.lang,
            lemma: mark.lemma,
            known: false,
          })
          const undo: VocabEvent | null = event && {
            id: uuidv7(),
            lang: event.lang,
            kind: "undo",
            target: event.id,
            at: new Date().toISOString(),
          }
          // Marking switched off and on since: the session now never had the word.
          const live = this.disposed ? DifficultWordsSession.live : this
          if (!live) {
            if (undo) void sendMessage("recordDifficultWordEvents", { events: [undo] })
            return
          }
          live.takeBack(mark, undo, live !== this)
        },
      },
    })
  }

  /**
   * Marks a word again after an undone "I know it", where the answers had it,
   * and judges again with the undo the paragraphs whose answers came after the
   * record. `judgeAgain`: this session never had the word, so that is all of
   * them on screen.
   */
  private takeBack(mark: DifficultWordMark, undo: VocabEvent | null, judgeAgain: boolean) {
    const events = undo ? [undo] : []
    if (!judgeAgain) {
      this.scanner.showLemma(mark.lang, mark.lemma, events)
      return
    }
    this.scanner.showLemma(mark.lang, mark.lemma)
    if (undo) this.scanner.refreshVisible(events)
  }

  // ---- records

  /**
   * A record of what the reader did with a word. A marked word's carries the
   * lemma it was marked under and the version that marked it (`hl`), so the
   * server stores it under that lemma and counts it with the words seen.
   */
  private event(word: RecordedWord, kind: VocabWordEventKind): VocabEvent | null {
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
        this.scanner.retryLevel(lang)
        continue
      }
      if (this.dismissedLevels.has(lang) || this.view.levelLang === lang) continue
      if (!this.levelQueue.includes(lang)) this.levelQueue.push(lang)
    }
    if (!this.view.levelLang && this.levelQueue.length > 0) this.askNextLevel()
  }

  /** Asks the next language waiting, or closes the picker. */
  private askNextLevel() {
    this.setView({ levelLang: this.levelQueue.shift() ?? null })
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
    if (!this.signedOut || document.visibilityState !== "visible") return
    void sendMessage("getDifficultWordsAccess", undefined)
      .then((access) => {
        if (this.disposed || !this.signedOut || access === "signedOut") return
        this.signedOut = false
        toastManager.close(SIGNED_OUT_TOAST_ID)
        if (access === "denied") {
          showRestrictedNotice()
          this.options.onRestricted()
          return
        }
        this.scanner.resume()
      })
      .catch(() => {})
  }

  // ---- the pointer

  private onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return
    this.pointer = { x: event.clientX, y: event.clientY }
    if (!this.frame) this.frame = requestAnimationFrame(this.updateHover)
  }

  private updateHover = () => {
    this.frame = 0
    const pointer = this.pointer
    const mark = pointer ? this.scanner.markAt(pointer.x, pointer.y) : null
    if (mark === this.hovered) return
    this.setHovered(mark)
    if (mark) {
      this.clearTimer("hideCheckTimer")
      this.clearTimer("showCheckTimer")
      if (this.view.check?.mark !== mark) {
        this.showCheckTimer = setTimeout(() => this.showCheck(mark), CHECK_DELAY_MS)
      }
    } else {
      this.clearTimer("showCheckTimer")
      if (this.view.check && !this.overCheck) this.hideCheckSoon()
    }
  }

  private setHovered(mark: DifficultWordMark | null) {
    this.hovered = mark
    this.scanner.setHover(mark)
    const block = mark?.block ?? null
    if (block === this.hoveredBlock) return
    this.hoveredBlock?.removeAttribute(DIFFICULT_WORD_HOVER_ATTRIBUTE)
    block?.setAttribute(DIFFICULT_WORD_HOVER_ATTRIBUTE, "")
    this.hoveredBlock = block
  }

  private showCheck(mark: DifficultWordMark) {
    this.showCheckTimer = null
    if (this.hovered !== mark) return
    // An answer may have painted the word again meanwhile.
    const current = this.scanner.currentMark(mark)
    if (!current) return
    if (current !== mark) this.setHovered(current)
    const rect = lastLineRect(current.range)
    this.setView({ check: { mark: current, rect: { right: rect.right, top: rect.top } } })
  }

  private hideCheckSoon() {
    this.clearTimer("hideCheckTimer")
    this.hideCheckTimer = setTimeout(() => {
      this.hideCheckTimer = null
      this.setView({ check: null })
    }, CHECK_DELAY_MS)
  }

  // The words moved under the pointer: what it is over is found again on its next move.
  private onScroll = () => {
    if (this.hovered) this.setHovered(null)
    this.clearTimer("showCheckTimer")
    if (this.view.check) this.setView({ check: null })
  }

  private onPointerDown = (event: PointerEvent) => {
    this.down = event.button === 0 ? { x: event.clientX, y: event.clientY } : null
  }

  // A click on a marked word opens its card, once it is clear it was one
  // click: a second one selects the word, as it would without the marks.
  // The press itself always reaches the page, so selecting still works.
  private onClick = (event: MouseEvent) => {
    if (event.button !== 0) return
    if (event.detail >= 2) {
      this.clearTimer("openTimer")
      return
    }
    const down = this.down
    this.down = null
    if (event.detail !== 1 || !down) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLOP_PX) return
    if (window.getSelection()?.isCollapsed === false) return
    const passesThrough = event
      .composedPath()
      .some((node) => node instanceof Element && node.matches(PASS_THROUGH_SELECTOR))
    if (passesThrough) return
    const mark = this.scanner.markAt(event.clientX, event.clientY)
    if (!mark) return

    event.preventDefault()
    event.stopImmediatePropagation()
    this.clearTimer("openTimer")
    this.openTimer = setTimeout(() => {
      this.openTimer = null
      // An answer may have painted the word again meanwhile.
      const current = this.disposed ? null : this.scanner.currentMark(mark)
      if (current) this.open(current)
    }, OPEN_DELAY_MS)
  }

  private open(mark: DifficultWordMark) {
    this.clearTimer("showCheckTimer")
    if (this.view.check) this.setView({ check: null })
    this.scanner.noteSeen(mark)

    if (this.options.isAnnotationMode()) {
      const session: SelectionSession = {
        id: -1,
        createdAt: Date.now(),
        selectionSnapshot: {
          text: mark.word,
          ranges: [
            {
              startContainer: mark.range.startContainer,
              startOffset: mark.range.startOffset,
              endContainer: mark.range.endContainer,
              endOffset: mark.range.endOffset,
            },
          ],
        },
        contextSnapshot: { text: this.scanner.paragraphOf(mark), paragraphs: [] },
        noteOrigin: getWebPageNoteOrigin(),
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
    this.options.setRequest({
      actionId: action.id,
      selectionText: mark.word,
      cleanSelection: mark.word,
      contextText: this.scanner.paragraphOf(mark),
      surface: ANALYTICS_SURFACE.DIFFICULT_WORDS,
      sessionKey: this.nextCardKey,
      rerunNonce: 0,
      noteOrigin: getWebPageNoteOrigin(),
    })
    const rect = lastLineRect(mark.range)
    this.setView({
      card: { mark, anchor: { x: rect.left, y: rect.bottom + 4 }, key: this.nextCardKey },
    })
  }

  // ---- state

  private clearTimer(name: "showCheckTimer" | "hideCheckTimer" | "openTimer") {
    const timer = this[name]
    if (timer) clearTimeout(timer)
    this[name] = null
  }

  private setView(next: Partial<DifficultWordsView>) {
    // A ✓ taken away under the pointer, as when it is pressed, hears no pointerleave.
    if (next.check === null) this.overCheck = false
    this.view = { ...this.view, ...next }
    this.notify()
  }

  private notify() {
    for (const listener of this.listeners) listener()
  }
}
