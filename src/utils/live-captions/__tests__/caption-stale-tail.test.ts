import type { CaptionPipeline, CaptionView, Clock, TentativeOutcome } from "../caption-pipeline"
import type { ReplayEvent } from "../replay"
import { writeFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { LIVE_NEWS_NOPUNCT_REPLAY } from "../__fixtures__/live-news-nopunct.fixture"
import { LIVE_NEWS_SAMPLE_REPLAY } from "../__fixtures__/live-news-sample.fixture"
import { LIVE_NEWS_TRUETEXT_REPLAY } from "../__fixtures__/live-news-truetext.fixture"
import { createTwoLayerPipeline, DEFAULT_TENTATIVE_THROTTLE } from "../caption-pipeline"

// Same prefix-stable stand-in translator as caption-metrics: appending to the tail
// appends to its "translation", so under the fake translator a stale-but-prefix
// adoption never churns (the longer translation extends the shorter). Real churn —
// where a longer sentence's translation reorders the earlier words — only shows up
// with the real translator, measured by the dev-Chrome replay and noted in the report.
const fakeTranslate = (text: string) => text.toUpperCase()
const RTT_MS = 600

const FIXTURES: Record<string, ReplayEvent[]> = {
  sample: LIVE_NEWS_SAMPLE_REPLAY,
  truetext: LIVE_NEWS_TRUETEXT_REPLAY,
  nopunct: LIVE_NEWS_NOPUNCT_REPLAY,
}

const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0)

interface TimedView extends CaptionView {
  at: number
}

interface RunResult {
  views: TimedView[]
  requests: number
  discards: number
  merges: number
  staleUsed: number
}

interface SimDeps {
  translate: (text: string) => Promise<string>
  onView: (view: CaptionView) => void
  onTentativeOutcome: (outcome: TentativeOutcome) => void
  clock: Clock
}

async function runPipeline(
  replay: ReplayEvent[],
  make: (deps: SimDeps) => CaptionPipeline,
  delayMs: number,
): Promise<RunResult> {
  const views: TimedView[] = []
  let now = 0
  let requests = 0
  let discards = 0
  let merges = 0
  let staleUsed = 0

  const queue: { at: number; seq: number; run: () => void }[] = []
  let seq = 0
  const schedule = (at: number, run: () => void) => queue.push({ at, seq: seq++, run })

  const clock: Clock = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const handle = { cancelled: false }
      schedule(now + ms, () => {
        if (!handle.cancelled) fn()
      })
      return handle
    },
    clearTimeout: (handle) => {
      if (handle) (handle as { cancelled: boolean }).cancelled = true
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
    onView: (view) => views.push({ at: now, ...view }),
    onTentativeOutcome: (outcome) => {
      if (outcome === "discarded") discards++
      else if (outcome === "merged") merges++
      else if (outcome === "staleUsed") staleUsed++
    },
    clock,
  })

  for (const event of replay) {
    schedule(event.atMs, () =>
      pipeline.handleEvent({ kind: event.kind, text: event.text, translation: event.translation }),
    )
  }

  const drainMicrotasks = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }
  while (queue.length > 0) {
    queue.sort((a, b) => a.at - b.at || a.seq - b.seq)
    const event = queue.shift()!
    now = event.at
    event.run()
    await drainMicrotasks()
  }
  return { views, requests, discards, merges, staleUsed }
}

function sourceWordsSeenTimeline(replay: ReplayEvent[]): { at: number; value: number }[] {
  let priorUtterances = 0
  let max = 0
  return replay.map((event) => {
    const seen = Math.max(max, priorUtterances + wordCount(event.text))
    max = seen
    if (event.kind === "final") priorUtterances += wordCount(event.text)
    return { at: event.atMs, value: seen }
  })
}

function translatedWordsShown(view: CaptionView): number {
  return view.lines.reduce(
    (sum, line) =>
      sum + (line.translation && line.translatedText ? wordCount(line.translatedText) : 0),
    0,
  )
}

const firstReach = (series: { at: number; value: number }[], k: number): number | null =>
  series.find((point) => point.value >= k)?.at ?? null

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * values.length))]!
}

function translationLatencies(replay: ReplayEvent[], views: TimedView[]): number[] {
  const seen = sourceWordsSeenTimeline(replay)
  const covered = views.map((view) => ({ at: view.at, value: translatedWordsShown(view) }))
  const total = seen[seen.length - 1]!.value
  const latencies: number[] = []
  for (let k = 1; k <= total; k++) {
    const seenAt = firstReach(seen, k)
    const coveredAt = firstReach(covered, k)
    if (seenAt !== null && coveredAt !== null) latencies.push(coveredAt - seenAt)
  }
  return latencies
}

const firstTranslationAtMs = (views: TimedView[]): number | null =>
  views.find((view) => translatedWordsShown(view) > 0)?.at ?? null

/** A committed translation, once shown, must never change to different non-empty text. */
function committedTranslationRewrites(views: TimedView[]): number {
  const firstSeen = new Map<string, string>()
  let rewrites = 0
  for (const view of views)
    for (const line of view.lines) {
      if (line.tentative || !line.translation) continue
      const seen = firstSeen.get(line.text)
      if (seen === undefined) firstSeen.set(line.text, line.translation)
      else if (seen !== line.translation) rewrites++
    }
  return rewrites
}

const THROTTLE = { stableAfter: 2, maxCommitChars: 160, throttle: DEFAULT_TENTATIVE_THROTTLE }
const makeOldRule = (deps: SimDeps) =>
  createTwoLayerPipeline({ ...deps, ...THROTTLE, adoptStaleTail: false })
const makeNewRule = (deps: SimDeps) =>
  createTwoLayerPipeline({ ...deps, ...THROTTLE, adoptStaleTail: true })

function report(replay: ReplayEvent[], run: RunResult) {
  const latencies = translationLatencies(replay, run.views)
  return {
    firstMs: firstTranslationAtMs(run.views),
    p50: percentile(latencies, 50),
    p90: percentile(latencies, 90),
    requests: run.requests,
    discards: run.discards,
    staleUsed: run.staleUsed,
    merges: run.merges,
  }
}

describe("stale-tail adoption vs the discard-unless-latest rule", () => {
  it("adopts a still-prefix translation instead of discarding it, and never rewrites a commit", async () => {
    for (const replay of Object.values(FIXTURES)) {
      const oldRule = await runPipeline(replay, makeOldRule, RTT_MS)
      const newRule = await runPipeline(replay, makeNewRule, RTT_MS)

      // The old rule throws away every slower-than-speech request; the new rule turns
      // those into shown prefixes, so it discards no more than the old rule.
      expect(newRule.discards).toBeLessThanOrEqual(oldRule.discards)
      // The mechanism actually fires (a prefix was adopted) only under the new rule.
      expect(oldRule.staleUsed).toBe(0)
      // Showing more, sooner, never comes at the cost of rewriting a committed line.
      expect(committedTranslationRewrites(newRule.views)).toBe(0)
      expect(committedTranslationRewrites(oldRule.views)).toBe(0)
    }
  })

  it("the new rule covers the first word no later and the median no later (600 ms round-trip)", async () => {
    const regressions: string[] = []
    for (const [name, replay] of Object.entries(FIXTURES)) {
      const oldRule = report(replay, await runPipeline(replay, makeOldRule, RTT_MS))
      const newRule = report(replay, await runPipeline(replay, makeNewRule, RTT_MS))
      if (oldRule.firstMs !== null && newRule.firstMs !== null && newRule.firstMs > oldRule.firstMs)
        regressions.push(`${name}: first ${oldRule.firstMs}->${newRule.firstMs}`)
      if (oldRule.p50 !== null && newRule.p50 !== null && newRule.p50 > oldRule.p50)
        regressions.push(`${name}: p50 ${oldRule.p50}->${newRule.p50}`)
    }
    expect(regressions).toEqual([])
  })

  it("on the sample, the new rule adopts at least one stale prefix at 600 ms", async () => {
    const newRule = await runPipeline(FIXTURES.sample!, makeNewRule, RTT_MS)
    expect(newRule.staleUsed).toBeGreaterThan(0)
  })

  // STALE_OUT=path dumps the full old-vs-new table (3 fixtures x 2 rules x 0/600 ms)
  // for the report. Vitest swallows console output, so write a file.
  // Full old-vs-new table (3 fixtures x 2 rules x 0/600 ms). Vitest swallows console
  // output, so STALE_OUT=path writes it to a file for the report.
  it("produces the comparison table (written to STALE_OUT when set)", async () => {
    const table: Record<string, unknown> = {}
    for (const [name, replay] of Object.entries(FIXTURES))
      for (const delay of [0, RTT_MS]) {
        table[`${name}/old/${delay}`] = report(
          replay,
          await runPipeline(replay, makeOldRule, delay),
        )
        table[`${name}/new/${delay}`] = report(
          replay,
          await runPipeline(replay, makeNewRule, delay),
        )
      }
    if (process.env.STALE_OUT) writeFileSync(process.env.STALE_OUT, JSON.stringify(table, null, 2))
    expect(Object.keys(table).length).toBe(12)
  })
})
