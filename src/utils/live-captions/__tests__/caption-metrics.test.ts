import type { CaptionPipeline, CaptionView } from "../caption-pipeline"
import type { ReplayEvent } from "../replay"
import { describe, expect, it } from "vitest"
import { LIVE_NEWS_SAMPLE_REPLAY } from "../__fixtures__/live-news-sample.fixture"
import {
  createAzureBuiltinPipeline,
  createCommitThenTranslatePipeline,
  createTwoLayerPipeline,
} from "../caption-pipeline"

// A deterministic stand-in for the local translator: prefix-stable, so a growing
// tail grows its "translation" by appending, and a rewritten word churns its
// prefix — the same shape the real translation has, without the network. Azure
// built-in uses no local translator; it replays the recognizer's own zh-Hans.
const fakeTranslate = (text: string) => Promise.resolve(text.toUpperCase())

const REPLAY = LIVE_NEWS_SAMPLE_REPLAY

const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0)
const flush = async () => {
  for (let i = 0; i < 25; i++) await Promise.resolve()
}

interface TimedView extends CaptionView {
  at: number
}

async function runPipeline(
  make: (deps: {
    translate: (text: string) => Promise<string>
    onView: (view: CaptionView) => void
  }) => CaptionPipeline,
): Promise<{ views: TimedView[]; requests: number }> {
  const views: TimedView[] = []
  let now = 0
  let requests = 0
  const pipeline = make({
    translate: (text) => {
      requests++
      return fakeTranslate(text)
    },
    onView: (view) => views.push({ at: now, ...view }),
  })
  for (const event of REPLAY) {
    now = event.atMs
    // Azure built-in reads the recognizer's translation off the event; the two
    // in-house pipelines ignore it and translate the text locally.
    pipeline.handleEvent({ kind: event.kind, text: event.text, translation: event.translation })
    await flush()
  }
  return { views, requests }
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

/** Words whose translation is actually shown (committed, or tentative when non-empty). */
function translatedWordsShown(view: CaptionView): number {
  return view.lines.reduce((sum, line) => sum + (line.translation ? wordCount(line.text) : 0), 0)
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
 * How long each source word waits between being seen and being covered by a
 * shown translation — the peer's definition: count only words a translation
 * actually covers on screen, not ones still waiting.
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

/**
 * Chars the forming line showed and then rewrote in place, over the final
 * translation length. Growing a tail by appending holds the prefix (no churn);
 * a corrected word, or Azure re-translating the whole line, churns the prefix.
 * A forming line clearing to empty is a commit, not a rewrite, so it is skipped.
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

describe("live caption pipelines on the live news sample (36 s, Azure built-in captured)", () => {
  it("compares commit-then-translate (old), two-layer (new) and Azure built-in", async () => {
    const old = await runPipeline((deps) =>
      createCommitThenTranslatePipeline({ ...deps, maxSegmentChars: 80 }),
    )
    const next = await runPipeline((deps) =>
      createTwoLayerPipeline({ ...deps, stableAfter: 2, maxCommitChars: 160 }),
    )
    const azure = await runPipeline(({ onView }) => createAzureBuiltinPipeline({ onView }))

    const report = (label: string, run: { views: TimedView[]; requests: number }) => {
      const latencies = translationLatencies(run.views)
      return {
        label,
        latencyP50Ms: percentile(latencies, 50),
        latencyP90Ms: percentile(latencies, 90),
        churnRatio: Number(churnRatio(run.views).toFixed(3)),
        requests: run.requests,
        onScreenLines: maxOnScreenLines(run.views),
        formingMaxChars: maxFormingChars(run.views),
      }
    }
    const oldStats = report("old: commit-then-translate", old)
    const newStats = report("new: two-layer", next)
    const azureStats = report("azure: built-in", azure)
    // Read these off the test output for the report; the recognizer thins its own
    // partials, so absolute latencies are an upper bound on a denser live stream.

    console.table([oldStats, newStats, azureStats])
    if (process.env.METRICS_OUT) {
      const { writeFileSync } = await import("node:fs")
      writeFileSync(
        process.env.METRICS_OUT,
        JSON.stringify([oldStats, newStats, azureStats], null, 2),
      )
    }

    // Robust invariants only — the three-way comparison itself is read above.
    expect(old.requests).toBeGreaterThan(0)
    expect(next.requests).toBeGreaterThan(0)
    // Azure spends no local translator calls: its translation is bundled by the
    // recognizer (and paid for in Azure minutes on the server instead).
    expect(azure.requests).toBe(0)
    // Covering speech sooner, worst first: Azure built-in (bundled) ≤ two-layer
    // (tentative tail) ≤ commit-then-translate (waits for a sentence).
    expect(azureStats.latencyP50Ms!).toBeLessThanOrEqual(newStats.latencyP50Ms!)
    expect(newStats.latencyP50Ms!).toBeLessThanOrEqual(oldStats.latencyP50Ms!)
    // No mode ever rewrites a committed translation once shown.
    expect(committedTranslationRewrites(old.views)).toBe(0)
    expect(committedTranslationRewrites(next.views)).toBe(0)
    expect(committedTranslationRewrites(azure.views)).toBe(0)
    // The old mode shows only committed translations, so it rewrites nothing in place.
    expect(oldStats.churnRatio).toBe(0)
    // Azure built-in re-translates the whole growing line every partial: heavy
    // in-place churn, the cost of its low latency.
    expect(azureStats.churnRatio).toBeGreaterThan(newStats.churnRatio)
    // Both in-house modes bound the forming line; Azure built-in lets it grow for
    // the whole run-on utterance — the unbounded-line problem they were built to fix.
    expect(newStats.formingMaxChars).toBeLessThanOrEqual(220)
    expect(oldStats.formingMaxChars).toBeLessThanOrEqual(120)
    expect(azureStats.formingMaxChars).toBeGreaterThan(newStats.formingMaxChars)
  })
})
