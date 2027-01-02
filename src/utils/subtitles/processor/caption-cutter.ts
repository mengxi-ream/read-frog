import type { SubtitlesFragment } from "../types"
import type { CaptionLine } from "./caption-lines"
import type { CaptionWord } from "./caption-words"
import type { WordCut } from "./segmentation-answer"
import type { SubtitlesAiSegmentation } from "@/types/config/subtitles"
import { askAiForSentences } from "./ai-segmentation"
import { cutIntoLines, findSentencesToBreak } from "./caption-lines"
import { lacksSentenceMarks, toCaptionWords } from "./caption-words"

const STRETCH_MS = 120_000
/**
 * Words sent along on both sides of a stretch without marks, so the model sees whether a sentence
 * goes on, and each stretch can be asked about on its own.
 */
const CONTEXT_WORDS = 30
const ASK_ALL_CONCURRENCY = 3

/** Two minutes of a track, asked about once. */
interface Stretch {
  /** The indexes of its words: from the first up to, but not including, the second. */
  from: number
  to: number
  /**
   * In captions with marks, the sentences starting here that are too long and have no place to
   * break: all the AI is asked about. Null in captions without, where it is asked about everything.
   */
  sentences: CaptionWord[][] | null
  state: "waiting" | "asked" | "done" | "failed"
}

export interface CaptionCutterOptions {
  fragments: readonly SubtitlesFragment[]
  language: string
  cut: SubtitlesAiSegmentation
  askAi?: (words: string[]) => Promise<WordCut[]>
}

/**
 * A track as its words, and what is known of each: whether a sentence ends after it, whether a line
 * may break there. The lines shown anywhere are worked out from that, so the two ways to cut differ
 * only in how long a line may be, and no cut can lose a word.
 */
export class CaptionCutter {
  lines: CaptionLine[]
  /** Called with `lines` cut anew. `isAsked`: because the reader changed the setting. */
  onLinesChange: ((change: { isAsked: boolean }) => void) | null = null

  /** With what the AI told of them, kept also while it is turned off. */
  private readonly words: CaptionWord[]
  /**
   * The words as they came, with what their own marks tell. A stretch is asked about in these, so
   * that the cache knows it again whatever was asked before it.
   */
  private readonly ownWords: CaptionWord[]
  private readonly language: string
  private readonly askAi: (words: string[]) => Promise<WordCut[]>
  private readonly stretches: Stretch[] = []
  private cut: SubtitlesAiSegmentation

  constructor({ fragments, language, cut, askAi = askAiForSentences }: CaptionCutterOptions) {
    this.words = toCaptionWords(fragments, language)
    this.language = language
    this.cut = cut
    this.askAi = askAi
    this.findStretches()
    this.ownWords = this.words.map((word) => ({ ...word }))
    this.lines = this.linesWithoutAi
  }

  /** Cut one way from start to end, whatever the AI has answered so far. */
  get linesWithoutAi(): CaptionLine[] {
    return cutIntoLines(this.ownWords, this.language, this.cut)
  }

  setCut(cut: SubtitlesAiSegmentation) {
    if (cut === this.cut) return
    this.cut = cut
    this.cutAgain({ isAsked: true })
  }

  /**
   * Asks the AI about what is said between two times, where it was not asked yet. What it failed to
   * answer waits until a call for a time without it: a step or two near it does not ask again.
   */
  askAbout(startMs: number, endMs: number) {
    for (const stretch of this.stretches) {
      if (stretch.state === "asked" || stretch.state === "done") continue
      if (!this.isBetween(stretch, startMs, endMs)) {
        stretch.state = "waiting"
      } else if (stretch.state === "waiting") {
        void this.ask(stretch)
      }
    }
  }

  /**
   * Asks about the whole track. What the AI fails to answer stays cut by our own rules.
   * `assertWanted` throws once nobody waits for it any more, and nothing more is asked then.
   */
  async askAboutAll(assertWanted: () => void): Promise<void> {
    const waiting = this.stretches.filter((stretch) => stretch.state === "waiting")
    const askInTurn = async () => {
      for (let stretch = waiting.shift(); stretch; stretch = waiting.shift()) {
        assertWanted()
        await this.ask(stretch)
      }
    }
    await Promise.all(Array.from({ length: ASK_ALL_CONCURRENCY }, askInTurn))
  }

  /** Lets what the AI failed to answer be asked about again at once. */
  forgetFailures() {
    for (const stretch of this.stretches) {
      if (stretch.state === "failed") stretch.state = "waiting"
    }
  }

  private findStretches() {
    const { words } = this
    for (let from = 0, to = 0; from < words.length; from = to) {
      const end = words[from]!.start + STRETCH_MS
      while (to < words.length && words[to]!.start < end) to++
      const stretchWords = words.slice(from, to)
      const hasMarks = !lacksSentenceMarks(stretchWords)
      for (const word of stretchWords) word.isCut = hasMarks
      this.stretches.push({ from, to, sentences: hasMarks ? [] : null, state: "waiting" })
    }

    // A sentence can run on into the next stretch: it is asked about with the one it starts in.
    for (const sentence of findSentencesToBreak(words)) {
      this.stretches
        .findLast(({ from }) => words[from]!.start <= sentence[0]!.start)
        ?.sentences?.push(sentence)
    }
    for (const stretch of this.stretches) {
      if (stretch.sentences?.length === 0) stretch.state = "done"
    }
  }

  private isBetween({ from, to, sentences }: Stretch, startMs: number, endMs: number): boolean {
    return (sentences ?? [this.words.slice(from, to)]).some(
      (words) => words[0]!.start < endMs && words.at(-1)!.end > startMs,
    )
  }

  private async ask(stretch: Stretch): Promise<void> {
    stretch.state = "asked"
    const { from, to, sentences } = stretch
    try {
      if (sentences) {
        const cuts = await this.askAi(sentences.flat().map((word) => word.text))
        let offset = 0
        for (const sentence of sentences) {
          this.takePauses(sentence, cuts.slice(offset, (offset += sentence.length)))
        }
      } else {
        const first = Math.max(0, from - CONTEXT_WORDS)
        const asked = this.ownWords.slice(first, to + CONTEXT_WORDS)
        const cuts = await this.askAi(asked.map((word) => word.text))
        this.takeSentences(stretch, first, cuts)
      }
    } catch {
      stretch.state = "failed"
      return
    }
    stretch.state = "done"
    if (this.cut !== "off") this.cutAgain({ isAsked: false })
  }

  /**
   * Captions can have their "?" and "!" and leave out "。". Where the AI sees several sentences in
   * one, they are taken as it wrote them, as in captions without marks.
   */
  private takePauses(sentence: CaptionWord[], cuts: WordCut[]) {
    const isSeveral = cuts.slice(0, -1).some((cut) => cut.endsSentence)
    sentence.forEach((word, index) => {
      if (word.endsSentence) return
      const cut = cuts[index]!
      if (isSeveral) Object.assign(word, cut)
      else word.isPause = cut.isPause || cut.endsSentence
    })
  }

  private takeSentences({ from, to }: Stretch, first: number, cuts: WordCut[]) {
    // The sentence under way at either end is taken whole, or half of it would stay cut by our own
    // rules until the next stretch is asked about.
    let start = from - first
    let end = to - first
    while (start > 0 && !cuts[start - 1]!.endsSentence) start--
    while (end < cuts.length && !cuts[end - 1]!.endsSentence) end++
    for (let index = start; index < end; index++) {
      const word = this.words[first + index]!
      if (!word.isCut) Object.assign(word, cuts[index], { isCut: true })
    }
  }

  private cutAgain(change: { isAsked: boolean }) {
    this.lines =
      this.cut === "off" ? this.linesWithoutAi : cutIntoLines(this.words, this.language, this.cut)
    this.onLinesChange?.(change)
  }
}

/**
 * Short lines by our own rules alone, for a reader that is not on the video: the summary and Chat
 * have the same text whatever is set and whatever the AI has answered.
 */
export function cutByRules(
  fragments: readonly SubtitlesFragment[],
  language: string,
): CaptionLine[] {
  return new CaptionCutter({ fragments, language, cut: "short" }).lines
}
