import type { HotkeyChord, HotkeyRegistrationHandle } from "@tanstack/hotkeys"
import type { Config } from "@/types/config/config"
import type {
  DifficultWordsFrameCommand,
  DifficultWordsFrameEvent,
  FrameMark,
} from "@/utils/difficult-words/frames"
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
import { isReadFrogEbookSection } from "@/utils/ebook-section"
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

/** At most this often, the page hears that the reader is reading in the book. */
const ACTIVITY_REPORT_MS = 1_000

type StartCommand = Extract<DifficultWordsFrameCommand, { kind: "start" }>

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
 * presses, scrolls and keys while the page may ask about words: its
 * spot-check waits for the reader to settle, and hears only the top frame.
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

  const start = ({ asking: asks, hidden }: StartCommand) => {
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
      layer.start()
    }
    for (const [lang, lemma] of hidden) layer.hideLemma(lang, lemma)
  }

  const stop = () => {
    if (marksTimer) clearTimeout(marksTimer)
    marksTimer = null
    layer?.dispose()
    layer = null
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
      default:
        break
    }
  }

  // ---- the reader reading in the book, for the page's spot-check
  let pointer: { x: number; y: number } | null = null
  let selecting = false
  let reportedAt = Number.NEGATIVE_INFINITY

  const reportActivity = (atOnce = false) => {
    if (!layer || !asking) return
    const at = performance.now()
    if (!atOnce && at - reportedAt < ACTIVITY_REPORT_MS) return
    reportedAt = at
    tell({ kind: "active", pointer: pointer && toTopViewport(pointer), selecting })
  }
  const onPointerAt = (event: MouseEvent) => {
    pointer = { x: event.clientX, y: event.clientY }
  }
  const onPress = (event: MouseEvent) => {
    onPointerAt(event)
    reportActivity()
  }
  const onKey = () => reportActivity()
  const onSelectionChange = () => {
    const selected = document.getSelection()?.isCollapsed === false
    if (selected === selecting) return
    selecting = selected
    reportActivity(true)
  }
  // Capture: the reader may stop a press or key from going further.
  const listening = { capture: true, passive: true } as const
  window.addEventListener("pointermove", onPointerAt, listening)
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
    }
  })

  const releaseShortcut = () => {
    shortcut?.unregister()
    shortcut = null
  }

  // Taken only while the account may use difficult words, as the page takes it.
  const bindShortcut = async () => {
    releaseShortcut()
    if (!config?.difficultWords.enabled) return
    const key = getDifficultWordsShortcut(config.difficultWords)
    if (isShortcutEmpty(key) || !isValidShortcut(key)) return
    const access = await sendMessage("getDifficultWordsAccess", undefined).catch(
      () => "unknown" as const,
    )
    if (disposed || (access !== "allowed" && access !== "unknown")) return
    // Bound again meanwhile, by a later change.
    releaseShortcut()
    shortcut = HotkeyManager.getInstance().register(
      key as HotkeyChord,
      () => tell({ kind: "toggle" }),
      { ignoreInputs: true, preventDefault: true, stopPropagation: true },
    )
  }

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
  const onPageHide = () => {
    if (!layer) return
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
    window.removeEventListener("pointermove", onPointerAt, listening)
    window.removeEventListener("pointerdown", onPress, listening)
    window.removeEventListener("wheel", onPress, listening)
    window.removeEventListener("keydown", onKey, listening)
    document.removeEventListener("selectionchange", onSelectionChange)
    removeCommandListener()
    unwatchConfig()
    releaseShortcut()
    stop()
  }
}
