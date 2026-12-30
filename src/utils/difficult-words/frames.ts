import type { VocabEvent, VocabLang, VocabLangVersion } from "@read-frog/api-contract"
import type { LayerCheck, LayerMark, LookedUpWord, OpenedMark } from "./layer"
import type { DifficultWordAsk, DifficultWordsFailure } from "./types"

// What a book section of the readfrog.app ebook reader and the page's
// marking say to each other. Each section is a frame of the page, so it marks
// its own words (a layer, see layer.ts), and the session in the top frame
// shows the card, ✓, level picker and spot-check for it. They talk through the
// background, which knows each frame's id: content scripts in two frames of a
// tab cannot message each other directly.

/** A marked word in a frame, by an id the frame gave it. */
export interface FrameMark extends LayerMark {
  id: number
}

/** The reader reading in a frame, which the top window does not hear. */
export interface FrameActivity {
  /**
   * Where the pointer was last seen in the frame, in the top window's viewport
   * as it was then, which holds as the frame moves under it; `null` once the
   * pointer left the frame, or before it came.
   */
  pointer: { x: number; y: number } | null
  /** Whether text is selected in the frame, which has the selection toolbar up. */
  selecting: boolean
  /** Whether the reader pressed, scrolled or typed there since it last said, not only moved the pointer. */
  interacted: boolean
}

/** What a frame's layer tells the session. */
export type DifficultWordsFrameEvent =
  /** The frame can mark its words: once loaded, and whenever the session announces itself. */
  | { kind: "hello" }
  /** The words marked and the words picked to ask about changed. */
  | { kind: "marks"; lemmas: string[]; asks: DifficultWordAsk[] }
  | { kind: "check"; check: LayerCheck<FrameMark> | null }
  | { kind: "open"; opened: Omit<OpenedMark<FrameMark>, "range"> }
  /** `sentAt` is a wall-clock time (ms since the epoch), the frames' clocks being their own. */
  | { kind: "needsLevel"; langs: VocabLang[]; sentAt: number }
  | { kind: "failure"; failure: DifficultWordsFailure }
  | { kind: "recovered" }
  /** The frame is going away with its marks, as a section does when the reader leaves it. */
  | { kind: "gone" }
  /** The reader pressed the difficult-words key in the frame, which has the focus. */
  | { kind: "toggle" }
  /** The word the session was told was looked up is the one selected here (see `lookup`). */
  | { kind: "lookedUp"; word: LookedUpWord }
  /**
   * The reader pressed, scrolled or typed a key in the frame, selected text
   * or let it go, or moved the pointer there, while the session may ask
   * about words: its spot-check waits for the reader to settle, away from
   * where its card shows, and hears only the top window. At most once a
   * second, what came since sent once the second is up; at once when
   * `selecting` changes or the pointer leaves the frame.
   */
  | ({ kind: "active" } & FrameActivity)

/** What the session tells a frame's layer. */
export type DifficultWordsFrameCommand =
  /** Sent to every frame: those that can mark their words say hello. */
  | { kind: "announce" }
  /**
   * Nothing to do: whether the frame is still there. A frame that goes says
   * so as it unloads, but Chrome drops what a frame removed from the page
   * sends; the background tells the page of one it can no longer reach.
   */
  | { kind: "ping" }
  /**
   * Mark the words: `hidden` are the words the reader said they know that the
   * server may not have counted yet; `asking`, whether requests ask the
   * server to pick words for the spot-check; `signedOut`, whether the server
   * refused the page as signed out, when the frame asks nothing until `resume`.
   */
  | {
      kind: "start"
      asking: boolean
      hidden: Array<[VocabLang, string]>
      signedOut: boolean
    }
  | { kind: "stop" }
  | { kind: "asking"; asking: boolean }
  | { kind: "hideLemma"; lang: VocabLang; lemma: string }
  | { kind: "showLemma"; lang: VocabLang; lemma: string; events?: VocabEvent[] }
  | { kind: "refreshVisible"; events: VocabEvent[] }
  | { kind: "retryLevel"; lang: VocabLang }
  | { kind: "noteVersions"; versions: VocabLangVersion[] }
  | { kind: "noteLevel"; lang: VocabLang; v: number }
  | { kind: "noteNotLearning"; lang: VocabLang }
  | { kind: "resetAccount" }
  | { kind: "resume" }
  | { kind: "noteSeen"; mark: LayerMark }
  /**
   * The reader looked up `word`, which the ebook reader relayed from a frame
   * as text alone: the frame it is selected in counts it seen, if marked, and
   * says which word it is (`lookedUp`).
   */
  | { kind: "lookup"; word: string }
  | { kind: "checkPointer"; over: boolean }
  | { kind: "dropCheck" }
