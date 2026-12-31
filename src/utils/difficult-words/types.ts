import type { VocabJudgeOutput, VocabLang, VocabLangVersion } from "@read-frog/api-contract"
import type { SurfaceByFeature } from "@/types/analytics"
import { VOCAB_LANGS } from "@read-frog/api-contract"

/** Why a `vocab.judge` request did not go through, as the page acts on it. */
export type DifficultWordsFailure =
  | { kind: "signedOut" }
  /** The server refused this account the scan. */
  | { kind: "restricted" }
  | { kind: "dailyLimit"; resetAt: string | null }
  | { kind: "rateLimited"; resetAt: string | null }
  /** No connection, or the server failing: tried again on its own. */
  | { kind: "offline" }
  /** Anything else, a request the server refused as malformed among them. */
  | { kind: "error" }

export type DifficultWordsJudgeResponse =
  | { ok: true; output: VocabJudgeOutput }
  | { ok: false; failure: DifficultWordsFailure }

/** What the popup shows for a tab. */
export interface DifficultWordsTabState {
  enabled: boolean
  /** How many different words are marked on the page. */
  count: number
}

/** Where marking was switched on from. */
export type DifficultWordsSurface = SurfaceByFeature["difficult_words"]

/** A word whose marks one tab removed (`known`) or brought back, for the other tabs. */
export interface DifficultWordLemmaChange {
  lang: VocabLang
  lemma: string
  known: boolean
}

/** What makes marks in the open tabs out of date; each kind says what becomes of them. */
export type DifficultWordsThresholdChange =
  /** Newer thresholds, as an answer gave them: the stale paragraphs off screen are judged again. */
  | { kind: "versions"; versions: VocabLangVersion[] }
  /** The reader picked a level: the language's paragraphs on screen are judged again too. */
  | { kind: "level"; lang: VocabLang; v: number }
  /** The reader is not learning a language (`skipped`), or takes that back: its marks go, or it is judged again. */
  | { kind: "notLearning"; lang: VocabLang; skipped: boolean }
  /** The account changed: every mark and version goes, and all is judged afresh. */
  | { kind: "account" }

/** A marked word the reader saw, with the lemma it was marked under and the version that marked it. */
export interface DifficultWordSeen {
  lang: VocabLang
  v: number
  /** As on the page: what the server is sent. */
  word: string
  lemma: string
}

/**
 * A word the server picked to ask the reader whether they know (a
 * spot-check), with the sentence it is in.
 */
export interface DifficultWordAsk {
  lang: VocabLang
  /** As on the page. */
  word: string
  /** The lemma it was picked under. */
  lemma: string
  /** The chance it was picked, which its answer carries back. */
  p: number
  /** Its sentence, up to the word and from it on. */
  before: string
  after: string
}

const VOCAB_LANG_SET: ReadonlySet<string> = new Set(VOCAB_LANGS)

export function isVocabLang(value: unknown): value is VocabLang {
  return typeof value === "string" && VOCAB_LANG_SET.has(value)
}
