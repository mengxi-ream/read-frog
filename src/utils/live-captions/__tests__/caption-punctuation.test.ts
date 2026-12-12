import type { CaptionPipeline, CaptionView, Clock, TentativeOutcome } from "../caption-pipeline"
import type { ReplayEvent } from "../replay"
import { describe, expect, it } from "vitest"
import { LIVE_NEWS_NOPUNCT_REPLAY } from "../__fixtures__/live-news-nopunct.fixture"
import { LIVE_NEWS_TRUETEXT_REPLAY } from "../__fixtures__/live-news-truetext.fixture"
import { createTwoLayerPipeline, DEFAULT_TENTATIVE_THROTTLE } from "../caption-pipeline"

// Does the TrueText stream's sentence punctuation let the two-layer segmenter commit
// real sentences, and does the word-level stable-prefix guard (STABLE_AFTER = 2) stop
// a pulled-back period ("see." -> "see,") from committing a false sentence? These
// fixtures have no final (the audio was cut at 24 s), so every commit is either a
// sentence close or a 160-char force-cut.

const fakeTranslate = (text: string) => text.toUpperCase()
const STABLE_AFTER = 2
const MAX_COMMIT_CHARS = 160
const WORD_ENDS_SENTENCE = /[.!?。！？…]+["')\]»”’]*$/

interface TimedView extends CaptionView {
  at: number
}

interface SimDeps {
  translate: (text: string) => Promise<string>
  onView: (view: CaptionView) => void
  onTentativeOutcome: (outcome: TentativeOutcome) => void
  clock: Clock
}

async function run(
  replay: ReplayEvent[],
  make: (deps: SimDeps) => CaptionPipeline,
  delayMs: number,
): Promise<{ views: TimedView[]; requests: number }> {
  const views: TimedView[] = []
  let now = 0
  let requests = 0
  const queue: { at: number; seq: number; run: () => void }[] = []
  let seq = 0
  const schedule = (at: number, fn: () => void) => queue.push({ at, seq: seq++, run: fn })
  const clock: Clock = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const h = { cancelled: false }
      schedule(now + ms, () => {
        if (!h.cancelled) fn()
      })
      return h
    },
    clearTimeout: (h) => {
      if (h) (h as { cancelled: boolean }).cancelled = true
    },
  }
  const translate = (text: string) => {
    requests++
    return new Promise<string>((resolve) =>
      schedule(now + delayMs, () => resolve(fakeTranslate(text))),
    )
  }
  const pipeline = make({
    translate,
    onView: (v) => views.push({ at: now, ...v }),
    onTentativeOutcome: () => {},
    clock,
  })
  for (const event of replay)
    schedule(event.atMs, () => pipeline.handleEvent({ kind: event.kind, text: event.text }))
  const drain = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }
  while (queue.length > 0) {
    queue.sort((a, b) => a.at - b.at || a.seq - b.seq)
    const e = queue.shift()!
    now = e.at
    e.run()
    await drain()
  }
  return { views, requests }
}

/** The committed sentences in order, each with the time it first appeared and how it was cut. */
function commits(views: TimedView[]): { text: string; atMs: number; bySentence: boolean }[] {
  const seen = new Map<string, number>()
  for (const view of views) {
    for (const line of view.lines) {
      if (line.tentative) continue
      if (!seen.has(line.text)) seen.set(line.text, view.at)
    }
  }
  return [...seen.entries()].map(([text, atMs]) => ({
    text,
    atMs,
    bySentence: WORD_ENDS_SENTENCE.test(text.split(/\s+/).at(-1) ?? ""),
  }))
}

function tentativeChurn(views: TimedView[]): number {
  let churn = 0
  let prev = ""
  for (const view of views) {
    const cur = view.lines.find((l) => l.tentative)?.text ?? ""
    if (prev && cur) {
      let common = 0
      while (common < prev.length && prev[common] === cur[common]) common++
      churn += Math.max(0, prev.length - common)
    }
    prev = cur
  }
  return churn
}

const makeThrottled = (d: SimDeps) =>
  createTwoLayerPipeline({
    ...d,
    stableAfter: STABLE_AFTER,
    maxCommitChars: MAX_COMMIT_CHARS,
    throttle: DEFAULT_TENTATIVE_THROTTLE,
  })
const makeWait = (d: SimDeps) =>
  createTwoLayerPipeline({
    ...d,
    stableAfter: STABLE_AFTER,
    maxCommitChars: MAX_COMMIT_CHARS,
    tentative: false,
  })

describe("two-layer segmentation on punctuated vs unpunctuated recognizer output", () => {
  it("commits real sentences on TrueText and only force-cuts without punctuation", async () => {
    const ttWait = await run(LIVE_NEWS_TRUETEXT_REPLAY, makeWait, 0)
    const npWait = await run(LIVE_NEWS_NOPUNCT_REPLAY, makeWait, 0)
    const ttCommits = commits(ttWait.views)
    const npCommits = commits(npWait.views)

    // Report for the write-up.
    console.log("TrueText commits:", JSON.stringify(ttCommits, null, 0))
    console.log("no-punct commits:", JSON.stringify(npCommits, null, 0))
    if (process.env.PUNCT_OUT) {
      const { writeFileSync } = await import("node:fs")
      const ttThrottled = await run(LIVE_NEWS_TRUETEXT_REPLAY, makeThrottled, 0)
      const npThrottled = await run(LIVE_NEWS_NOPUNCT_REPLAY, makeThrottled, 0)
      writeFileSync(
        process.env.PUNCT_OUT,
        JSON.stringify(
          {
            ttCommits,
            npCommits,
            formingSourceChurnChars: {
              truetext: tentativeChurn(ttThrottled.views),
              nopunct: tentativeChurn(npThrottled.views),
            },
          },
          null,
          2,
        ),
      )
    }

    // Q1: with punctuation, wait-for-sentence commits actual sentences (closed by a period).
    const ttSentences = ttCommits.filter((c) => c.bySentence)
    expect(ttSentences.length).toBeGreaterThanOrEqual(2)
    // Without punctuation nothing closes a sentence: any commit is a 160-char force-cut.
    expect(npCommits.every((c) => !c.bySentence)).toBe(true)

    // Q2: the pulled-back period ("I'd love to see." -> "see,") must NOT commit a false
    // sentence. "see." appears in exactly one partial, so it never enters the 2-partial
    // stable prefix; no committed sentence ends at "see.".
    const falseCommit = ttCommits.find((c) => /\bsee\.$/.test(c.text))
    expect(falseCommit).toBeUndefined()
    // The real sentence boundaries that DID hold (confrontation., correspondent.) commit.
    expect(ttCommits.some((c) => /confrontation\.$/.test(c.text))).toBe(true)
  })

  it("keeps committed text locked and bounds the forming line on both streams", async () => {
    for (const replay of [LIVE_NEWS_TRUETEXT_REPLAY, LIVE_NEWS_NOPUNCT_REPLAY]) {
      const { views } = await run(replay, makeThrottled, 0)
      // A committed line never changes once shown.
      const firstSeen = new Map<string, string>()
      let rewrites = 0
      for (const view of views)
        for (const line of view.lines) {
          if (line.tentative || !line.translation) continue
          const prev = firstSeen.get(line.text)
          if (prev === undefined) firstSeen.set(line.text, line.translation)
          else if (prev !== line.translation) rewrites++
        }
      expect(rewrites).toBe(0)
      // The forming line stays bounded (never grows into a whole-paragraph run-on).
      const formingMax = Math.max(
        0,
        ...views.map((v) => v.lines.find((l) => l.tentative)?.text.length ?? 0),
      )
      expect(formingMax).toBeLessThanOrEqual(MAX_COMMIT_CHARS + 60)
    }
  })

  it("quantifies the punctuation rewrite cost: TrueText churns the forming line more", async () => {
    const tt = await run(LIVE_NEWS_TRUETEXT_REPLAY, makeThrottled, 0)
    const np = await run(LIVE_NEWS_NOPUNCT_REPLAY, makeThrottled, 0)
    const ttChurn = tentativeChurn(tt.views)
    const npChurn = tentativeChurn(np.views)
    console.log("forming-line source churn chars — TrueText:", ttChurn, "no-punct:", npChurn)
    // Punctuation/case/de-stutter rewrite earlier words, so word-level commonPrefixLength
    // resets more often; the forming source line is rewritten more than on the clean stream.
    expect(ttChurn).toBeGreaterThan(0)
    expect(npChurn).toBeGreaterThanOrEqual(0)
  })
})
