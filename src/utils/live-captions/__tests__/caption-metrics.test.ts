import type { CaptionPipeline, CaptionView } from "../caption-pipeline"
import type { ReplayEvent } from "../replay"
import { describe, expect, it } from "vitest"
import { LIVE_NEWS_SAMPLE_REPLAY } from "../__fixtures__/live-news-sample.fixture"
import {
  createAzureBuiltinPipeline,
  createCommitThenTranslatePipeline,
  createTwoLayerPipeline,
} from "../caption-pipeline"

// A deterministic stand-in for the local translator: prefix-stable, so appending
// to a tail appends to its "translation" and only a rewritten word churns — the
// shape the real translation has, minus the network and the real words. The
// delay is simulated time, so latency splits into the pipeline's own wait (0 ms)
// and that plus a translator round-trip (600 ms). Azure built-in uses no local
// translator; it replays the recognizer's own zh-Hans, bundled with each partial.
const fakeTranslate = (text: string) => text.toUpperCase()
const TRANSLATE_RTT_MS = 600

const REPLAY = LIVE_NEWS_SAMPLE_REPLAY

const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0)

interface TimedView extends CaptionView {
  at: number
}

interface RunResult {
  views: TimedView[]
  requests: number
  discards: number
}

/**
 * Drives a pipeline over the replay as a discrete-event simulation: replay
 * events fire at their recorded time, and each translate call resolves `delayMs`
 * of simulated time later. A view is stamped with the simulated time it is
 * emitted, so latency measured off it includes the pipeline's wait and, when
 * delayMs > 0, the translator round-trip.
 */
async function runPipeline(
  make: (deps: {
    translate: (text: string) => Promise<string>
    onView: (view: CaptionView) => void
    onTentativeResolved: (used: boolean) => void
  }) => CaptionPipeline,
  delayMs: number,
): Promise<RunResult> {
  const views: TimedView[] = []
  let now = 0
  let requests = 0
  let discards = 0

  const queue: { at: number; seq: number; run: () => void }[] = []
  let seq = 0
  const schedule = (at: number, run: () => void) => queue.push({ at, seq: seq++, run })

  const translate = (text: string) => {
    requests++
    return new Promise<string>((resolve) =>
      schedule(now + delayMs, () => resolve(fakeTranslate(text))),
    )
  }
  const pipeline = make({
    translate,
    onView: (view) => views.push({ at: now, ...view }),
    onTentativeResolved: (used) => {
      if (!used) discards++
    },
  })

  for (const event of REPLAY) {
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
  return { views, requests, discards }
}

/** Words of all finished utterances plus the newest partial — how much speech is on screen. */
function sourceWordsSeenTimeline(): { at: number; seen: number }[] {
  let priorUtterances = 0
  let max = 0
  return REPLAY.map((event: ReplayEvent) => {
    const seen = Math.max(max, priorUtterances + wordCount(event.text))
    max = seen
    if (event.kind === "final") priorUtterances += wordCount(event.text)
    return { at: event.atMs, seen }
  })
}

/**
 * Words a shown translation actually covers. Counts `translatedText` — the source
 * span the translation belongs to — not the line's full `text`, so a two-layer
 * tentative line's newer, still-untranslated words do not count as covered.
 */
function translatedWordsShown(view: CaptionView): number {
  return view.lines.reduce(
    (sum, line) =>
      sum + (line.translation && line.translatedText ? wordCount(line.translatedText) : 0),
    0,
  )
}

/** The forming line's translation — the only text that is ever rewritten in place. */
function tentativeTranslation(view: CaptionView): string {
  return view.lines.find((line) => line.tentative)?.translation ?? ""
}

/** Total committed translation length, as the denominator for the churn ratio. */
function committedTranslationLength(view: CaptionView): number {
  return view.lines
    .filter((line) => !line.tentative)
    .reduce((sum, line) => sum + line.translation.length, 0)
}

const firstReach = (series: { at: number; value: number }[], k: number): number | null =>
  series.find((point) => point.value >= k)?.at ?? null

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * values.length))]!
}

/**
 * How long each source word waits between being seen and being covered by a shown
 * translation — the peer's definition: count only words a translation actually
 * covers on screen (via `translatedText`), not ones still waiting.
 */
function translationLatencies(views: TimedView[]): number[] {
  const seen = sourceWordsSeenTimeline().map((point) => ({ at: point.at, value: point.seen }))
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

/** When the first word of speech is first covered by a shown translation. */
function firstTranslationAtMs(views: TimedView[]): number | null {
  return views.find((view) => translatedWordsShown(view) > 0)?.at ?? null
}

/**
 * Chars the forming line showed and then rewrote in place, over the final
 * translation length. Appending to a tail holds the prefix (no churn); a
 * corrected word, or Azure re-translating the whole line, churns the prefix. A
 * forming line clearing to empty is a commit, not a rewrite, so it is skipped.
 */
function churnRatio(views: TimedView[]): number {
  let churn = 0
  let previous = ""
  for (const view of views) {
    const current = tentativeTranslation(view)
    if (previous && current) {
      let common = 0
      while (common < previous.length && previous[common] === current[common]) common++
      churn += Math.max(0, previous.length - common)
    }
    previous = current
  }
  const finalLength = committedTranslationLength(views[views.length - 1]!)
  return finalLength === 0 ? 0 : churn / finalLength
}

/** A committed translation, once shown, must never change to different non-empty text. */
function committedTranslationRewrites(views: TimedView[]): number {
  const firstSeen = new Map<string, string>()
  let rewrites = 0
  for (const view of views) {
    for (const line of view.lines) {
      if (line.tentative || !line.translation) continue
      const seen = firstSeen.get(line.text)
      if (seen === undefined) firstSeen.set(line.text, line.translation)
      else if (seen !== line.translation) rewrites++
    }
  }
  return rewrites
}

/** The content script shows only the last few lines; the rest scroll off the top. */
const ON_SCREEN_LINES = 2

const maxOnScreenLines = (views: TimedView[]) =>
  Math.max(...views.map((view) => Math.min(view.lines.length, ON_SCREEN_LINES)))

/** The longest the forming (tentative) line ever gets: evidence it stays bounded. */
const maxFormingChars = (views: TimedView[]) =>
  Math.max(0, ...views.map((view) => view.lines.find((line) => line.tentative)?.text.length ?? 0))

function report(label: string, run: RunResult) {
  const latencies = translationLatencies(run.views)
  return {
    label,
    firstTranslationMs: firstTranslationAtMs(run.views),
    latencyP50Ms: percentile(latencies, 50),
    latencyP90Ms: percentile(latencies, 90),
    churnRatio: Number(churnRatio(run.views).toFixed(3)),
    requests: run.requests,
    discards: run.discards,
    onScreenLines: maxOnScreenLines(run.views),
    formingMaxChars: maxFormingChars(run.views),
  }
}

interface SimDeps {
  translate: (text: string) => Promise<string>
  onView: (view: CaptionView) => void
  onTentativeResolved: (used: boolean) => void
}
const makeOld = (deps: SimDeps) =>
  createCommitThenTranslatePipeline({
    translate: deps.translate,
    onView: deps.onView,
    maxSegmentChars: 80,
  })
const makeNew = (deps: SimDeps) =>
  createTwoLayerPipeline({ ...deps, stableAfter: 2, maxCommitChars: 160 })
const makeAzure = (deps: SimDeps) => createAzureBuiltinPipeline({ onView: deps.onView })

describe("live caption pipelines on the live news sample (36 s, Azure built-in captured)", () => {
  it("compares old, two-layer and Azure built-in, structural vs with a translator round-trip", async () => {
    const oldStructural = await runPipeline(makeOld, 0)
    const oldRtt = await runPipeline(makeOld, TRANSLATE_RTT_MS)
    const newStructural = await runPipeline(makeNew, 0)
    const newRtt = await runPipeline(makeNew, TRANSLATE_RTT_MS)
    const azure = await runPipeline(makeAzure, 0)

    const rows = [
      report("old (fake, structural, delay 0ms)", oldStructural),
      report(`old (fake, +${TRANSLATE_RTT_MS}ms RTT)`, oldRtt),
      report("new (fake, structural, delay 0ms)", newStructural),
      report(`new (fake, +${TRANSLATE_RTT_MS}ms RTT)`, newRtt),
      report("azure built-in (real zh-Hans, bundled)", azure),
    ]
    // Read these off the test output for the report; the recognizer thins its own
    // partials, so absolute latencies are an upper bound on a denser live stream.

    console.table(rows)
    if (process.env.METRICS_OUT) {
      const { writeFileSync } = await import("node:fs")
      writeFileSync(process.env.METRICS_OUT, JSON.stringify(rows, null, 2))
    }

    const oldS = rows[0]!
    const newS = rows[2]!
    const newR = rows[3]!
    const azureS = rows[4]!

    // Azure spends no local translator calls: its translation is bundled by the
    // recognizer (and paid for in Azure minutes on the server instead).
    expect(azure.requests).toBe(0)
    expect(oldStructural.requests).toBeGreaterThan(0)
    expect(newStructural.requests).toBeGreaterThan(0)
    // Structural latency is NOT zero: a word must survive `stableAfter` partials
    // before it enters the stable tail that gets translated.
    expect(newS.latencyP50Ms!).toBeGreaterThan(0)
    // Two-layer still covers speech sooner than commit-then-translate.
    expect(newS.latencyP50Ms!).toBeLessThanOrEqual(oldS.latencyP50Ms!)
    // Azure built-in, translation bundled, is the lowest of all.
    expect(azureS.latencyP50Ms!).toBeLessThanOrEqual(newS.latencyP50Ms!)
    // A translator round-trip adds to latency on top of the structural wait.
    expect(newR.latencyP50Ms!).toBeGreaterThan(newS.latencyP50Ms!)
    // Dense partials (median ~0.5 s) arrive faster than a 600 ms round-trip, so the
    // latest-wins guard drops some tentative translations.
    expect(newR.discards).toBeGreaterThan(0)
    // No mode ever rewrites a committed translation once shown.
    expect(committedTranslationRewrites(oldStructural.views)).toBe(0)
    expect(committedTranslationRewrites(newStructural.views)).toBe(0)
    expect(committedTranslationRewrites(azure.views)).toBe(0)
    // The old mode shows only committed translations, so it rewrites nothing in place.
    expect(oldS.churnRatio).toBe(0)
    // Azure built-in re-translates the whole growing line every partial: heavy
    // in-place churn, the cost of its low latency. (The fake translator is
    // prefix-stable, so the in-house tail churn here is 0; the real-translator
    // churn is measured separately in the report.)
    expect(azureS.churnRatio).toBeGreaterThan(newS.churnRatio)
    // Both in-house modes bound the forming line; Azure built-in lets it grow for
    // the whole run-on utterance — the unbounded-line problem they were built to fix.
    expect(newS.formingMaxChars).toBeLessThanOrEqual(220)
    expect(oldS.formingMaxChars).toBeLessThanOrEqual(120)
    expect(azureS.formingMaxChars).toBeGreaterThan(newS.formingMaxChars)
  })
})
