import type { HotkeyChord, HotkeyRegistrationHandle } from "@tanstack/hotkeys"
import type { Config } from "@/types/config/config"
import type {
  DifficultWordsFrameCommand,
  DifficultWordsFrameEvent,
  FrameMark,
} from "@/utils/difficult-words/frames"
import type { LookedUpWord } from "@/utils/difficult-words/layer"
import type { DifficultWordMark } from "@/utils/difficult-words/scanner"
import { HotkeyManager } from "@tanstack/hotkeys"
import { storage } from "#imports"
import { env } from "@/env"
import { parseConfig } from "@/utils/config/repair"
import { getLocalConfig } from "@/utils/config/storage"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import { getDifficultWordsShortcut } from "@/utils/constants/difficult-words"
import { DocumentLayer } from "@/utils/difficult-words/layer"
import { uuidv7 } from "@/utils/difficult-words/uuid"
import { toTopViewport } from "@/utils/difficult-words/viewport"
import { isReadFrogEbookSection } from "@/utils/ebook-section-document"
import { createLogger } from "@/utils/logging/logger"
import { onMessage, sendMessage } from "@/utils/message"
import { isShortcutEmpty, isValidShortcut } from "@/utils/shortcut"

const log = createLogger("host/ebook-section-difficult-words")

/**
 * The reader shows a chapter a page at a time, through a box that clips the
 * rest: the page before and after this one (or the screen above and below,
 * scrolled) are judged ahead of the reader, as a web page's are.
 */
const SECTION_SCROLL_MARGIN = "100%"

/**
 * At most this often, the page hears that the reader is reading in the book,
 * or where the pointer is there: what came since is sent once the time is up,
 * or as the pointer leaves the book. Text selected or let go is told at once,
 * whenever it happens.
 */
const ACTIVITY_REPORT_MS = 1_000

type StartCommand = Extract<DifficultWordsFrameCommand, { kind: "start" }>

/** A word looked up, as the page hears it: a mark without its place in this document. */
function plainWord(word: LookedUpWord): LookedUpWord {
  return "lemma" in word
    ? { lang: word.lang, word: word.word, lemma: word.lemma, v: word.v }
    : { lang: word.lang, word: word.word }
}

/** The one range selected in the document, if it reads as `word`. */
function selectionOf(word: string): Range | null {
  const selection = document.getSelection()
  if (selection?.rangeCount !== 1) return null
  const range = selection.getRangeAt(0)
  return range.toString().trim() === word ? range : null
}

/** Whether this frame is a book section of the readfrog.app ebook reader. */
function isOfficialEbookSection() {
  return (
    window !== window.top &&
    isReadFrogEbookSection(document) &&
    // A blob: section has the origin of the reader that made it.
    env.WXT_OFFICIAL_SITE_ORIGINS.includes(window.location.origin)
  )
}

/**
 * Difficult words in a book section of the readfrog.app ebook reader. The
 * section is a frame of the reader page, out of reach of the page's marking,
 * so it marks its own words, as a layer of that marking (see
 * utils/difficult-words/frames.ts), while the session in the top frame shows
 * their card and ✓ and runs the rest. It marks while the session says so: a
 * session that starts announces itself, and one already running answers the
 * hello each section says once loaded. Every section the reader turns to
 * says it, so marking carries on from chapter to chapter.
 *
 * With the focus in the book, the page's key for difficult words never
 * reaches the top frame: this frame passes it on. So it does the reader's
 * presses, scrolls and keys, and where the pointer is, while the page may ask
 * about words: its spot-check waits for the reader to settle, away from the
 * pointer, and hears only the top frame.
 */
export async function setupEbookSectionDifficultWords(): Promise<() => void> {
  return isOfficialEbookSection() ? await markEbookSection() : () => {}
}

/** The marking of the book section this script runs in, for `setupEbookSectionDifficultWords`. */
export async function markEbookSection(): Promise<() => void> {
  const instance = uuidv7()
  let config: Config | null = await getLocalConfig()
  let layer: DocumentLayer | null = null
  let asking = false
  let marksTimer: ReturnType<typeof setTimeout> | null = null
  let shortcut: HotkeyRegistrationHandle | null = null
  /** The key `shortcut` is taken for. */
  let shortcutKey = ""
  /** Bumped by each `bindShortcut`: an older one's late answer is dropped. */
  let binding = 0
  let disposed = false
  const markIds = new WeakMap<DifficultWordMark, number>()
  let nextMarkId = 0

  const tell = (event: DifficultWordsFrameEvent) => {
    void sendMessage("sendDifficultWordsFrameEvent", { instance, event }).catch(() => {})
  }

  const frameMark = (mark: DifficultWordMark): FrameMark => {
    let id = markIds.get(mark)
    if (id === undefined) {
      nextMarkId += 1
      id = nextMarkId
      markIds.set(mark, id)
    }
    return { id, lang: mark.lang, word: mark.word, lemma: mark.lemma, v: mark.v }
  }

  // An answer paints its paragraphs one by one: the marks go to the page once it is done.
  const tellMarks = () => {
    if (marksTimer) return
    marksTimer = setTimeout(() => {
      marksTimer = null
      if (layer) tell({ kind: "marks", lemmas: layer.markedLemmas(), asks: layer.asks() })
    }, 0)
  }

  const start = ({ asking: asks, hidden, signedOut }: StartCommand) => {
    asking = asks
    if (!layer) {
      layer = new DocumentLayer(
        {
          judge: (blocks, events) =>
            sendMessage("judgeDifficultWords", {
              own: config?.language.targetCode,
              blocks,
              events,
              ask: asking,
            }),
          record: (events) => {
            void sendMessage("recordDifficultWordEvents", { events })
          },
          seen: (words) => {
            void sendMessage("recordDifficultWordsSeen", { seen: words })
          },
          onNeedsLevel: (langs, sentAt) =>
            tell({ kind: "needsLevel", langs, sentAt: performance.timeOrigin + sentAt }),
          onFailure: (failure) => tell({ kind: "failure", failure }),
          onRecovered: () => tell({ kind: "recovered" }),
          onMarksChange: tellMarks,
          onAsks: tellMarks,
          // A section with nothing to read, a cover or a picture, is no news.
          onEmpty: () => {},
          onCheck: (check) =>
            tell({
              kind: "check",
              check: check && { mark: frameMark(check.mark), rect: check.rect },
            }),
          onOpen: ({ mark, anchor, paragraph }) =>
            tell({ kind: "open", opened: { mark: frameMark(mark), anchor, paragraph } }),
        },
        { scrollMargin: SECTION_SCROLL_MARGIN },
      )
      // The page was refused as signed out: nothing is asked until it resumes the layers.
      if (signedOut) layer.halt({ kind: "signedOut" })
      layer.start()
      void bindShortcut()
    }
    for (const [lang, lemma] of hidden) layer.hideLemma(lang, lemma)
  }

  const stop = () => {
    if (marksTimer) clearTimeout(marksTimer)
    marksTimer = null
    if (!layer) return
    layer.dispose()
    layer = null
    if (!disposed) void bindShortcut()
  }

  // An undo comes with the word marked again: one for a section no longer
  // marking, as when the reader just left it, is still recorded.
  const recordUnapplied = (command: DifficultWordsFrameCommand) => {
    const events =
      command.kind === "showLemma" || command.kind === "refreshVisible" ? command.events : undefined
    if (events?.length) void sendMessage("recordDifficultWordEvents", { events }).catch(() => {})
  }

  const apply = (current: DocumentLayer, command: DifficultWordsFrameCommand) => {
    switch (command.kind) {
      case "hideLemma":
        current.hideLemma(command.lang, command.lemma)
        break
      case "showLemma":
        current.showLemma(command.lang, command.lemma, command.events)
        break
      case "refreshVisible":
        current.refreshVisible(command.events)
        break
      case "retryLevel":
        current.retryLevel(command.lang)
        break
      case "noteVersions":
        current.noteVersions(command.versions)
        break
      case "noteLevel":
        current.noteLevel(command.lang, command.v)
        break
      case "noteNotLearning":
        current.noteNotLearning(command.lang)
        break
      case "resetAccount":
        current.resetAccount()
        break
      case "resume":
        current.resume()
        break
      case "noteSeen":
        current.noteSeen(command.mark)
        break
      case "checkPointer":
        if (command.over) current.checkPointerEnter()
        else current.checkPointerLeave()
        break
      case "dropCheck":
        current.dropCheck()
        break
      case "lookup": {
        // Relayed to the page as text alone, by the ebook reader.
        const range = selectionOf(command.word)
        const looked = range && current.lookup(range, command.word)
        if (looked) tell({ kind: "lookedUp", word: plainWord(looked) })
        break
      }
      default:
        break
    }
  }

  // ---- the reader reading in the book, for the page's spot-check
  /**
   * Where the pointer was last seen here, in the top window's viewport as it
   * was then: a page turned moves this frame under a pointer at rest, and
   * nothing here hears of it. `null` once the pointer left.
   */
  let pointer: { x: number; y: number } | null = null
  let selecting = false
  /** Whether the reader pressed, scrolled or typed since the page last heard; `null`, nothing new. */
  let interactedSince: boolean | null = null
  let reportedAt = Number.NEGATIVE_INFINITY
  let reportTimer: ReturnType<typeof setTimeout> | null = null

  const sendActivity = () => {
    if (reportTimer) clearTimeout(reportTimer)
    reportTimer = null
    const interacted = interactedSince
    interactedSince = null
    if (interacted === null || !layer || !asking) return
    reportedAt = performance.now()
    tell({ kind: "active", pointer, selecting, interacted })
  }
  /** `interacted`: the reader pressed, scrolled or typed, not only moved the pointer. */
  const reportActivity = (interacted: boolean, atOnce = false) => {
    if (!layer || !asking) return
    interactedSince = interacted || interactedSince === true
    const wait = ACTIVITY_REPORT_MS - (performance.now() - reportedAt)
    if (atOnce || wait <= 0) sendActivity()
    else reportTimer ??= setTimeout(sendActivity, wait)
  }
  const onPointerAt = (event: MouseEvent) => {
    pointer = toTopViewport({ x: event.clientX, y: event.clientY })
  }
  // The page keeps its card from coming up under the pointer, so where it
  // rests in the book is news too, though moving it is no reading.
  const onPointerMove = (event: MouseEvent) => {
    onPointerAt(event)
    reportActivity(false)
  }
  // No relatedTarget: the pointer left this document, for the page or for the
  // reader around the book, which the page does not hear either. What waits
  // goes now, not up to a second later, though it may still reach the page
  // after the page heard the pointer itself. Then the pointer is forgotten:
  // a key pressed here afterwards says nothing of where it is.
  const onPointerOut = (event: MouseEvent) => {
    if (event.relatedTarget) return
    sendActivity()
    pointer = null
  }
  const onPress = (event: MouseEvent) => {
    onPointerAt(event)
    reportActivity(true)
  }
  const onKey = () => reportActivity(true)
  const onSelectionChange = () => {
    const selected = document.getSelection()?.isCollapsed === false
    if (selected === selecting) return
    selecting = selected
    reportActivity(true, true)
  }
  // Capture: the reader may stop a press or key from going further.
  const listening = { capture: true, passive: true } as const
  window.addEventListener("pointermove", onPointerMove, listening)
  window.addEventListener("pointerout", onPointerOut, listening)
  window.addEventListener("pointerdown", onPress, listening)
  window.addEventListener("wheel", onPress, listening)
  window.addEventListener("keydown", onKey, listening)
  document.addEventListener("selectionchange", onSelectionChange)

  const removeCommandListener = onMessage("difficultWordsFrameCommand", (message) => {
    const { instance: target, command } = message.data
    if (disposed || (target !== undefined && target !== instance)) return
    switch (command.kind) {
      case "announce":
        tell({ kind: "hello" })
        break
      case "ping":
        break
      case "start":
        start(command)
        break
      case "stop":
        stop()
        break
      case "asking":
        asking = command.asking
        break
      default:
        if (layer) apply(layer, command)
        else recordUnapplied(command)
    }
  })

  const releaseShortcut = () => {
    shortcut?.unregister()
    shortcut = null
    shortcutKey = ""
  }

  // Taken as the page takes it: while the page marks here, as on, it can
  // always be switched off, whatever became of the account; and while the
  // reader is signed in. Looked at again as marking starts or
  // stops here, the settings change, and the reader comes back to the book,
  // as the page asks again for its own key.
  const bindShortcut = async () => {
    binding += 1
    const run = binding
    const key = config?.difficultWords.enabled
      ? getDifficultWordsShortcut(config.difficultWords)
      : ""
    let wanted = !isShortcutEmpty(key) && isValidShortcut(key)
    if (wanted && !layer) {
      const signedIn = await sendMessage("getDifficultWordsSignedIn", undefined).catch(() => true)
      // Looked at again meanwhile: the later look decides.
      if (disposed || run !== binding) return
      wanted = signedIn
    }
    if (wanted && shortcut && shortcutKey === key) return
    releaseShortcut()
    if (!wanted) return
    shortcut = HotkeyManager.getInstance().register(
      key as HotkeyChord,
      () => tell({ kind: "toggle" }),
      { ignoreInputs: true, preventDefault: true, stopPropagation: true },
    )
    shortcutKey = key
  }
  const onFocus = () => {
    void bindShortcut().catch((error) => log.warn("Failed to bind the shortcut", { error }))
  }
  window.addEventListener("focus", onFocus)

  const unwatchConfig = storage.watch<Config>(`local:${CONFIG_STORAGE_KEY}`, (next) => {
    const previous = config
    config = next === null ? null : parseConfig(next).config
    if (
      previous?.difficultWords.enabled !== config?.difficultWords.enabled ||
      previous?.difficultWords.shortcut !== config?.difficultWords.shortcut
    ) {
      void bindShortcut().catch((error) => log.warn("Failed to bind the shortcut", { error }))
    }
  })

  // The reader left the section: its marks go, and the page forgets them.
  // Chrome drops what a frame removed from the page sends, so the page also
  // looks for its frames itself (see `ping` in utils/difficult-words/frames.ts).
  // A page kept for going back to (the back/forward cache) is only frozen,
  // with the page's marking: the section keeps marking for when it is back.
  const onPageHide = (event: PageTransitionEvent) => {
    if (!layer || event.persisted) return
    tell({ kind: "gone" })
    stop()
  }
  window.addEventListener("pagehide", onPageHide)

  void bindShortcut().catch((error) => log.warn("Failed to bind the shortcut", { error }))
  // A page marking already starts this section's marking in answer.
  tell({ kind: "hello" })

  return () => {
    disposed = true
    window.removeEventListener("pagehide", onPageHide)
    window.removeEventListener("focus", onFocus)
    window.removeEventListener("pointermove", onPointerMove, listening)
    window.removeEventListener("pointerout", onPointerOut, listening)
    window.removeEventListener("pointerdown", onPress, listening)
    window.removeEventListener("wheel", onPress, listening)
    window.removeEventListener("keydown", onKey, listening)
    document.removeEventListener("selectionchange", onSelectionChange)
    if (reportTimer) clearTimeout(reportTimer)
    removeCommandListener()
    unwatchConfig()
    releaseShortcut()
    stop()
  }
}
