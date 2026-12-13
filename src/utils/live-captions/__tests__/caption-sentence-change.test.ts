import type { CaptionRow, LiveCaptionDisplay } from "../caption-display"
import type { CaptionView, Clock } from "../caption-pipeline"
import type { ReplayEvent } from "../replay"
import { describe, expect, it } from "vitest"
import { LIVE_NEWS_NOPUNCT_REPLAY } from "../__fixtures__/live-news-nopunct.fixture"
import { LIVE_NEWS_SAMPLE_REPLAY } from "../__fixtures__/live-news-sample.fixture"
import { LIVE_NEWS_TRUETEXT_REPLAY } from "../__fixtures__/live-news-truetext.fixture"
import { selectLiveCaptionDisplay } from "../caption-display"
import { createTwoLayerPipeline, DEFAULT_TENTATIVE_THROTTLE } from "../caption-pipeline"

// Replays each recorded stream through the real two-layer pipeline and the real display
// selector (last two lines, as live-captions.ts slices them), with a 600 ms fake translator
// and the shipped throttle, and asserts the three sentence-change rules the fix is about:
// the translation row never regresses to an earlier sentence, never blanks once it has shown
// text, and the original row keeps one key for a sentence across its forming→committed commit.
const RTT_MS = 600
const fakeTranslate = (text: string) => text.toUpperCase()
const ordinal = (key: string): number => {
  const n = Number(key.replace(/^[cfs]/, ""))
  return Number.isNaN(n) ? -1 : n
}

const FIXTURES: Record<string, ReplayEvent[]> = {
  sample: LIVE_NEWS_SAMPLE_REPLAY,
  truetext: LIVE_NEWS_TRUETEXT_REPLAY,
  nopunct: LIVE_NEWS_NOPUNCT_REPLAY,
}

interface Frame {
  original: CaptionRow | null
  translation: CaptionRow | null
}

async function replay(events: ReplayEvent[]): Promise<Frame[]> {
  const frames: Frame[] = []
  let now = 0
  const queue: { at: number; seq: number; run: () => void }[] = []
  let seq = 0
  const schedule = (at: number, run: () => void) => queue.push({ at, seq: seq++, run })
  const clock: Clock = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const handle = { cancelled: false }
      schedule(now + ms, () => !handle.cancelled && fn())
      return handle
    },
    clearTimeout: (handle) => handle && ((handle as { cancelled: boolean }).cancelled = true),
  }
  let shown: LiveCaptionDisplay = { original: null, translation: null }
  const pipeline = createTwoLayerPipeline({
    translate: (text) =>
      new Promise<string>((r) => schedule(now + RTT_MS, () => r(fakeTranslate(text)))),
    onView: (view: CaptionView) => {
      const lines = view.lines
        .slice(-2)
        .map((l) => ({ key: l.key, text: l.text, translation: l.translation }))
      if (lines.length === 0) return
      shown = selectLiveCaptionDisplay(lines, shown)
      frames.push({ original: shown.original, translation: shown.translation })
    },
    stableAfter: 2,
    maxCommitChars: 160,
    throttle: DEFAULT_TENTATIVE_THROTTLE,
    clock,
  })
  for (const e of events)
    schedule(e.atMs, () =>
      pipeline.handleEvent({ kind: e.kind, text: e.text, translation: e.translation }),
    )
  while (queue.length > 0) {
    queue.sort((a, b) => a.at - b.at || a.seq - b.seq)
    const ev = queue.shift()!
    now = ev.at
    ev.run()
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }
  return frames
}

describe.each(Object.keys(FIXTURES))("sentence-change rules on %s", (name) => {
  it("never regresses or blanks the translation row, and keeps one key per sentence", async () => {
    const frames = await replay(FIXTURES[name]!)
    expect(frames.length).toBeGreaterThan(0)

    // The translation row only advances: its sentence ordinal never decreases.
    let lastZh = -1
    for (const f of frames) {
      if (!f.translation) continue
      const o = ordinal(f.translation.key)
      expect(o).toBeGreaterThanOrEqual(lastZh)
      lastZh = o
    }

    // Once the translation row has shown text, it never blanks again (only ended/silence would).
    const firstShown = frames.findIndex((f) => f.translation?.text)
    expect(firstShown).toBeGreaterThanOrEqual(0)
    for (const f of frames.slice(firstShown)) {
      expect(f.translation?.text).toBeTruthy()
    }

    // The original row's sentence ordinal only advances: a forming→committed commit of the
    // same sentence keeps its ordinal (one `s<n>` key), so it is never seen as a new sentence.
    let lastSrc = -1
    for (const f of frames) {
      if (!f.original) continue
      const o = ordinal(f.original.key)
      if (o < 0) continue // the listening placeholder
      expect(o).toBeGreaterThanOrEqual(lastSrc)
      lastSrc = o
    }
  })
})
