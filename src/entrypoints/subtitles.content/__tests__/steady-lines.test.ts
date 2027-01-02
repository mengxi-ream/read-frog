import type { WordCut } from "@/utils/subtitles/processor/segmentation-answer"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { isSameLine, lineKey } from "@/utils/subtitles/line-key"
import { CaptionCutter } from "@/utils/subtitles/processor/caption-cutter"
import { displaySubtitleAtom, sourceTrackAtom, subtitlesStore, translatedTrackAtom } from "../atoms"
import { SubtitlesScheduler } from "../subtitles-scheduler"
import { TranslationCoordinator } from "../translation-coordinator"

const mocks = vi.hoisted(() => ({
  translate: vi.fn<(batch: SubtitlesFragment[]) => Promise<SubtitlesFragment[]>>(),
  translateWithMachine: vi.fn<(text: string) => Promise<string>>(),
}))

vi.mock("@/utils/subtitles/processor/translator", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  translateSubtitles: mocks.translate,
  translateSubtitleWithMachine: mocks.translateWithMachine,
}))

const STEP_MS = 125

class FakeVideo extends EventTarget {
  currentTime = 0
  playbackRate = 1
  paused = false
  readyState = 4

  fire(...types: string[]) {
    for (const type of types) this.dispatchEvent(new Event(type))
  }
}

/** The same numbers every run, so that a failure can be looked into. */
function createRandom(seed: number) {
  let state = seed
  const next = () => {
    state = (state * 1_664_525 + 1_013_904_223) % 2 ** 32
    return state / 2 ** 32
  }
  return {
    chance: (share: number) => next() < share,
    between: (a: number, b: number) => a + next() * (b - a),
  }
}
type Random = ReturnType<typeof createRandom>

/** Six minutes of made-up speech, word by word. */
function speak({ chance, between }: Random, hasMarks: boolean): SubtitlesFragment[] {
  const vocabulary =
    "we had waited there since early morning for a boat that never came and then".split(" ")
  const words: SubtitlesFragment[] = []
  for (let now = 0, left = 0; now < 360_000;) {
    if (left <= 0) left = Math.round(between(1, 35))
    left--
    const mark = !hasMarks ? "" : left === 0 ? "." : chance(0.08) ? "," : ""
    const start = Math.round(now)
    now += between(120, 500)
    const word = vocabulary[Math.floor(between(0, vocabulary.length))]!
    words.push({ text: word + mark, start, end: Math.round(now) })
    if (left === 0 && chance(0.3)) now += between(200, 4000)
  }
  return words
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** What the video shows, and what the transcript has for the same line. */
function look() {
  const shown = subtitlesStore.get(displaySubtitleAtom)
  const row = shown && subtitlesStore.get(sourceTrackAtom).find((line) => isSameLine(line, shown))
  const translation =
    row &&
    subtitlesStore.get(translatedTrackAtom).find((line) => isSameLine(line, row))?.translation
  return { shown, row: row && { ...row, translation } }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

it.each([
  { hasMarks: false, ai: "fast", latency: [50, 800], failing: 0 },
  { hasMarks: false, ai: "slow", latency: [4000, 20_000], failing: 0 },
  { hasMarks: false, ai: "failing", latency: [300, 5000], failing: 0.5 },
  { hasMarks: true, ai: "fast", latency: [50, 800], failing: 0 },
  { hasMarks: true, ai: "failing", latency: [300, 5000], failing: 0.5 },
] as const)(
  "changes no line before it is over, with a $ai AI (marks: $hasMarks)",
  async ({ hasMarks, latency, failing }) => {
    const random = createRandom(7)
    const { chance, between } = random
    const words = speak(random, hasMarks)
    const answer = async () => {
      await wait(between(latency[0], latency[1]))
      if (chance(failing)) throw new Error("down")
    }
    mocks.translate.mockImplementation(async (batch) => {
      await answer()
      return batch.map((line) => ({ ...line, translation: `AI: ${line.text}` }))
    })
    mocks.translateWithMachine.mockImplementation(async (text) => {
      await wait(between(100, 600))
      return `Machine: ${text}`
    })

    const video = new FakeVideo()
    const getVideoElement = () => video as unknown as HTMLVideoElement
    const scheduler = new SubtitlesScheduler({ videoElement: getVideoElement() })
    const cutter = new CaptionCutter({
      fragments: words,
      language: "en",
      cut: "short",
      askAi: async (texts): Promise<WordCut[]> => {
        await answer()
        return texts.map((text) => ({ text, endsSentence: chance(0.08), isPause: chance(0.15) }))
      },
    })
    const coordinator = new TranslationCoordinator({
      getFragments: () => scheduler.getLinesToTranslate(),
      getVideoElement,
      getCurrentState: () => scheduler.getState(),
      getCutter: () => cutter,
      canAskAiForSentences: true,
      onTranslated: (lines) => scheduler.supplementSubtitles(lines),
      onStateChange: (state, data) => scheduler.setState(state, data),
      machinePlaceholder: true,
    })
    const cuts = { taken: 0 }
    cutter.onLinesChange = ({ isAsked }) => {
      cuts.taken++
      scheduler.setTrack(cutter.lines, { now: isAsked })
      coordinator.requestTick()
    }

    scheduler.reset()
    scheduler.setTrack(cutter.lines)
    scheduler.start()
    coordinator.start({ videoTitle: "", subtitlesTextContent: "" })

    const seen = new Set<string>()
    const wrong: unknown[] = []
    let before = look().shown
    for (let step = 0; step < 1600; step++) {
      // What the reader does may change the line; nothing else may.
      if (chance(0.02)) {
        video.currentTime = between(0, 350)
        video.fire("seeking")
        await vi.advanceTimersByTimeAsync(between(20, 400))
        video.fire("seeked", "timeupdate")
        before = null
      }
      if (chance(0.01)) {
        cutter.setCut(chance(0.5) ? "short" : "whole")
        before = null
      }
      if (chance(0.02)) {
        video.paused = !video.paused
        video.fire(video.paused ? "pause" : "play")
      }
      if (chance(0.02)) video.playbackRate = between(0.5, 3)

      await vi.advanceTimersByTimeAsync(STEP_MS)
      if (!video.paused) video.currentTime += (STEP_MS / 1000) * video.playbackRate
      if (step % 2) video.fire("timeupdate")

      const { shown, row } = look()
      const isUnderWay = before && Math.round(video.currentTime * 1000) < before.end
      if (isUnderWay) {
        const isSame =
          shown &&
          isSameLine(shown, before!) &&
          (before!.translation === undefined || shown.translation === before!.translation)
        if (!isSame) wrong.push({ step, before, shown })
      }
      if (shown && (!row || row.translation !== shown.translation)) wrong.push({ step, shown, row })
      if (shown?.translation) seen.add(lineKey(shown))
      before = shown
    }
    coordinator.stop()
    scheduler.stop()

    expect(wrong).toEqual([])
    expect(cutter.lines.map((line) => line.text).join(" ")).toBe(
      words.map((word) => word.text).join(" "),
    )
    expect(seen.size).toBeGreaterThan(20)
    expect(cuts.taken).toBeGreaterThan(5)
  },
)
