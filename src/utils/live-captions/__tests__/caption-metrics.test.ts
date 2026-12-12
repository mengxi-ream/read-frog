import type { CaptionPipeline, CaptionView } from "../caption-pipeline"
import { describe, expect, it } from "vitest"
import { SKY_NEWS_LIVE_REPLAY } from "../__fixtures__/sky-news-live.fixture"
import { createCommitThenTranslatePipeline, createTwoLayerPipeline } from "../caption-pipeline"

// A deterministic stand-in for the translator: prefix-stable, so a growing tail
// grows its "translation" by appending, and a rewritten word churns its prefix —
// the same shape the real translation has, without the network or real words.
const fakeTranslate = (text: string) => Promise.resolve(text.toUpperCase())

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
  for (const event of SKY_NEWS_LIVE_REPLAY) {
    now = event.atMs
    pipeline.handleEvent({ kind: event.kind, text: event.text })
    await flush()
  }
  return { views, requests }
}

/** Words of all finished utterances plus the newest partial — how much speech is on screen. */
function sourceWordsSeenTimeline(): { at: number; seen: number }[] {
  let priorUtterances = 0
  let max = 0
  return SKY_NEWS_LIVE_REPLAY.map((event) => {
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
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!
}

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
 * translation length. Growing the tail appends (prefix held, no churn); only a
 * corrected word churns. A forming line clearing to empty is a commit, not a
 * rewrite — its text moves to a committed line — so it is not counted.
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

describe("live caption pipelines on the Sky News fixture", () => {
  it("measures commit-then-translate (old) against two-layer (new)", async () => {
    const old = await runPipeline((deps) =>
      createCommitThenTranslatePipeline({ ...deps, maxSegmentChars: 80 }),
    )
    const next = await runPipeline((deps) =>
      createTwoLayerPipeline({ ...deps, stableAfter: 2, maxCommitChars: 160 }),
    )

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
    // Read these off the test output for the report; the fixture is thinned to one
    // partial per ~2 s, so the absolute latencies are an upper bound (see report).

    console.table([oldStats, newStats])
    if (process.env.METRICS_OUT) {
      const { writeFileSync } = await import("node:fs")
      writeFileSync(process.env.METRICS_OUT, JSON.stringify([oldStats, newStats], null, 2))
    }

    // Robust invariants only — the comparison itself is read from the table above.
    expect(old.requests).toBeGreaterThan(0)
    expect(next.requests).toBeGreaterThan(0)
    // The new mode covers speech with a tentative translation sooner than the old
    // one, which waits for a sentence to commit.
    expect(newStats.latencyP50Ms!).toBeLessThanOrEqual(oldStats.latencyP50Ms!)
    // Neither mode ever rewrites a committed translation once shown.
    expect(committedTranslationRewrites(old.views)).toBe(0)
    expect(committedTranslationRewrites(next.views)).toBe(0)
    // The old mode shows only committed translations, so it rewrites nothing.
    expect(oldStats.churnRatio).toBe(0)
    // Both modes bound the forming line; the unbounded growth was the original bug.
    expect(newStats.formingMaxChars).toBeLessThanOrEqual(220)
    expect(oldStats.formingMaxChars).toBeLessThanOrEqual(120)
  })
})
