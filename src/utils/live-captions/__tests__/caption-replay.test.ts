import type { RecordedTranscript } from "../__fixtures__/types"
import type { LiveCaptionDisplay } from "../caption-display"
import type { CaptionLine } from "../caption-pipeline"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LIVE_NEWS_NOPUNCT_REPLAY } from "../__fixtures__/live-news-nopunct.fixture"
import { LIVE_NEWS_SAMPLE_REPLAY } from "../__fixtures__/live-news-sample.fixture"
import { LIVE_NEWS_TRUETEXT_REPLAY } from "../__fixtures__/live-news-truetext.fixture"
import { selectLiveCaptionDisplay } from "../caption-display"
import { createCaptionPipeline } from "../caption-pipeline"

const TRANSLATION_MS = 600

interface Frame {
  atMs: number
  lines: CaptionLine[]
  display: LiveCaptionDisplay
}

/** Plays a recorded stream at its own pace, with a translator that takes 600 ms. */
async function play(events: RecordedTranscript[]): Promise<Frame[]> {
  const frames: Frame[] = []
  const startedAt = Date.now()
  let display: LiveCaptionDisplay = { original: null, translation: null }
  const pipeline = createCaptionPipeline({
    translate: (text) =>
      new Promise((resolve) => {
        setTimeout(() => resolve(text.toUpperCase()), TRANSLATION_MS)
      }),
    onView: ({ lines }) => {
      display = selectLiveCaptionDisplay(lines.slice(-2), display)
      frames.push({ atMs: Date.now() - startedAt, lines, display })
    },
  })
  for (const event of events) {
    await vi.advanceTimersByTimeAsync(event.atMs - (Date.now() - startedAt))
    pipeline.handleEvent(event)
  }
  await vi.advanceTimersByTimeAsync(5_000)
  return frames
}

const getOrdinal = (key: string) => Number(key.replace(/^\D+/, ""))

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe.each([
  ["with a translation", LIVE_NEWS_SAMPLE_REPLAY],
  ["with punctuation", LIVE_NEWS_TRUETEXT_REPLAY],
  ["without punctuation", LIVE_NEWS_NOPUNCT_REPLAY],
])("a recorded news stream %s", (_name, events) => {
  it("never changes a finished sentence, nor its translation once complete", async () => {
    const changes: string[] = []
    const finished = new Map<string, { text: string; translation: string }>()
    for (const { lines } of await play(events)) {
      for (const { key, text, translation, translating, tentative } of lines) {
        if (tentative) continue
        const before = finished.get(key)
        if (before && before.text !== text) changes.push(`${before.text} → ${text}`)
        if (before?.translation && before.translation !== translation) {
          changes.push(`${before.translation} → ${translation}`)
        }
        finished.set(key, { text, translation: translating ? "" : translation })
      }
    }
    expect(finished.size).toBeGreaterThan(0)
    expect(changes).toEqual([])
  })

  it("only ever moves on to later sentences, and never blanks the translation", async () => {
    const frames = await play(events)
    const first = frames.findIndex(({ display }) => display.translation?.text)
    expect(first).toBeGreaterThanOrEqual(0)
    let original = 0
    let translation = 0
    for (const { display } of frames.slice(first)) {
      expect(display.translation?.text).toBeTruthy()
      expect(getOrdinal(display.translation!.key)).toBeGreaterThanOrEqual(translation)
      translation = getOrdinal(display.translation!.key)
      if (!display.original) continue
      expect(getOrdinal(display.original.key)).toBeGreaterThanOrEqual(original)
      original = getOrdinal(display.original.key)
    }
  })

  it("shows the first translation within 1.5 seconds of the first words", async () => {
    const frames = await play(events)
    const first = frames.find(({ lines }) => lines.some((line) => line.translation))
    expect(first!.atMs - events[0]!.atMs).toBeLessThan(1_500)
  })
})

it("ends sentences where the punctuation holds, and not where it is taken back", async () => {
  const frames = await play(LIVE_NEWS_TRUETEXT_REPLAY)
  const sentences = frames.at(-1)!.lines.filter((line) => !line.tentative)
  expect(sentences.some((line) => line.text.endsWith("confrontation."))).toBe(true)
  expect(sentences.some((line) => line.text.endsWith("see."))).toBe(false)
})
