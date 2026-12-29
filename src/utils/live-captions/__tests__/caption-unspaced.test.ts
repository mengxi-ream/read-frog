import type { CaptionView } from "../caption-pipeline"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createTwoLayerPipeline, DEFAULT_TENTATIVE_THROTTLE } from "../caption-pipeline"

/** Plays a transcript that grows by two characters every 300 ms, then becomes final. */
async function play(transcript: string) {
  const requests: string[] = []
  const views: CaptionView[] = []
  const pipeline = createTwoLayerPipeline({
    translate: async (text) => {
      requests.push(text)
      return `[${text}]`
    },
    onView: (view) => views.push(view),
    stableAfter: 2,
    maxCommitChars: 160,
    throttle: DEFAULT_TENTATIVE_THROTTLE,
  })
  for (let end = 2; end < transcript.length; end += 2) {
    pipeline.handleEvent({ kind: "partial", text: transcript.slice(0, end) })
    await vi.advanceTimersByTimeAsync(300)
  }
  pipeline.handleEvent({ kind: "final", text: transcript })
  await vi.advanceTimersByTimeAsync(300)
  return { requests, views }
}

describe("captions of speech written without spaces", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it.each([
    ["Japanese", ["本日は新しい経済対策について説明します。", "まず物価高への対応です。"]],
    ["Chinese", ["我们今天讨论新的经济政策。", "首先是物价上涨的问题。"]],
  ])("translates %s while it is being said, and locks each sentence", async (_name, sentences) => {
    const { requests, views } = await play(sentences.join(""))

    const early = views.find((view) => view.lines[0]?.tentative && view.lines[0].translation)
    expect(early).toBeDefined()
    expect(sentences[0]!.startsWith(early!.lines[0]!.translatedText!)).toBe(true)
    expect(requests.length).toBeGreaterThan(sentences.length)

    expect(views.at(-1)!.lines).toEqual(
      sentences.map((text, index) => ({
        key: `c${index}`,
        text,
        translation: `[${text}]`,
        translatedText: text,
      })),
    )
  })
})
