import type { VocabEvent, VocabLang, VocabLangVersion } from "@read-frog/api-contract"
import type {
  DifficultWordsFrameCommand,
  DifficultWordsFrameEvent,
  FrameMark,
} from "@/utils/difficult-words/frames"
import type { DifficultWordsLayer, LayerListener, LayerMark } from "@/utils/difficult-words/layer"
import type { DifficultWordAsk } from "@/utils/difficult-words/types"

/**
 * A layer in a frame of the page, a book section of the ebook reader, as the
 * session drives it: what it says is passed on, and what the session does is
 * sent to it (see utils/difficult-words/frames.ts). Its marks, the words it
 * picked to ask about and its ✓ and card places are as it last said.
 */
export class FrameLayer implements DifficultWordsLayer {
  private lemmas: string[] = []
  private picked: DifficultWordAsk[] = []
  /** One object for each mark the frame named, so the session can tell one word's from another. */
  private readonly marks = new Map<number, FrameMark>()
  private asking: boolean | null = null

  constructor(
    readonly frameId: number,
    readonly instance: string,
    private readonly send: (command: DifficultWordsFrameCommand) => void,
    private readonly listener: LayerListener<FrameMark>,
  ) {}

  /**
   * Starts it marking: `hidden`, the words said known that the server may not
   * have yet; `signedOut`, the server refused the page as signed out, so it
   * asks nothing until resumed.
   */
  begin(asking: boolean, hidden: Array<[VocabLang, string]>, signedOut: boolean) {
    this.asking = asking
    this.send({ kind: "start", asking, hidden, signedOut })
  }

  start() {
    this.begin(false, [], false)
  }

  dispose() {
    this.send({ kind: "stop" })
  }

  /** Makes sure the frame is still there: one gone is told of (see `ping` in frames.ts). */
  ping() {
    this.send({ kind: "ping" })
  }

  /** Whether requests ask the server to pick words for the spot-check, sent when it changes. */
  setAsking(asking: boolean) {
    if (asking === this.asking) return
    this.asking = asking
    this.send({ kind: "asking", asking })
  }

  markedLemmas() {
    return this.lemmas
  }

  asks() {
    return this.picked
  }

  hideLemma(lang: VocabLang, lemma: string) {
    this.send({ kind: "hideLemma", lang, lemma })
  }

  showLemma(lang: VocabLang, lemma: string, events?: VocabEvent[]) {
    this.send(
      events && events.length > 0
        ? { kind: "showLemma", lang, lemma, events }
        : { kind: "showLemma", lang, lemma },
    )
  }

  refreshVisible(events: VocabEvent[]) {
    this.send({ kind: "refreshVisible", events })
  }

  retryLevel(lang: VocabLang) {
    this.send({ kind: "retryLevel", lang })
  }

  noteVersions(versions: VocabLangVersion[]) {
    this.send({ kind: "noteVersions", versions })
  }

  noteLevel(lang: VocabLang, v: number) {
    this.send({ kind: "noteLevel", lang, v })
  }

  noteNotLearning(lang: VocabLang) {
    this.send({ kind: "noteNotLearning", lang })
  }

  resetAccount() {
    this.send({ kind: "resetAccount" })
  }

  resume() {
    this.send({ kind: "resume" })
  }

  noteSeen({ lang, word, lemma, v }: LayerMark) {
    this.send({ kind: "noteSeen", mark: { lang, word, lemma, v } })
  }

  checkPointerEnter() {
    this.send({ kind: "checkPointer", over: true })
  }

  checkPointerLeave() {
    this.send({ kind: "checkPointer", over: false })
  }

  dropCheck() {
    this.send({ kind: "dropCheck" })
  }

  /** The reader looked up `word`, relayed from a frame as text: this one says if it has it selected. */
  lookup(word: string) {
    this.send({ kind: "lookup", word })
  }

  /**
   * What the frame said of its marks, ✓, card and requests. The session takes
   * the rest itself: its hello and goodbye (`gone`), the reader reading in it
   * (`active`), a word looked up in it (`lookedUp`), and its key (`toggle`),
   * which the page takes before that.
   */
  receive(event: DifficultWordsFrameEvent) {
    switch (event.kind) {
      case "marks": {
        this.lemmas = event.lemmas
        const hadAsks = this.picked.length > 0
        this.picked = event.asks
        this.listener.onMarksChange()
        if (hadAsks || this.picked.length > 0) this.listener.onAsks()
        break
      }
      case "check":
        this.listener.onCheck(
          event.check && { mark: this.markOf(event.check.mark), rect: event.check.rect },
        )
        break
      case "open":
        this.listener.onOpen({ ...event.opened, mark: this.markOf(event.opened.mark) })
        break
      case "needsLevel":
        // From the wall clock to this window's.
        this.listener.onNeedsLevel(event.langs, event.sentAt - performance.timeOrigin)
        break
      case "failure":
        this.listener.onFailure(event.failure)
        break
      case "recovered":
        this.listener.onRecovered()
        break
      default:
        break
    }
  }

  private markOf(mark: FrameMark): FrameMark {
    const known = this.marks.get(mark.id)
    if (
      known &&
      known.lang === mark.lang &&
      known.lemma === mark.lemma &&
      known.word === mark.word &&
      known.v === mark.v
    ) {
      return known
    }
    this.marks.set(mark.id, mark)
    return mark
  }
}
