import type { SubtitlesFragment } from "../../types"
import type { WordCut } from "../segmentation-answer"
import { describe, expect, it, vi } from "vitest"
import { CaptionCutter } from "../caption-cutter"
import { findSentenceLines } from "../caption-lines"

/** Captions that time each word, 400 ms apart. "|" is a silence of two seconds. */
function spoken(text: string): SubtitlesFragment[] {
  let now = 0
  return text.split(" ").flatMap((word) => {
    if (word === "|") {
      now += 2000
      return []
    }
    const start = now
    now += 400
    return [{ text: word, start, end: now }]
  })
}

/** Answers as if a sentence ended after every word "stop", and a pause came after every "pause". */
const cutByWord = async (words: string[]): Promise<WordCut[]> =>
  words.map((text) => ({
    text,
    endsSentence: text.startsWith("stop"),
    isPause: text.startsWith("pause"),
  }))
const answerByWord = vi.fn<typeof cutByWord>(cutByWord)

function createCutter(fragments: SubtitlesFragment[], askAi = answerByWord) {
  askAi.mockClear()
  return new CaptionCutter({ fragments, language: "en", cut: "short", askAi })
}

const textsOf = (cutter: CaptionCutter) => cutter.lines.map((line) => line.text)
const sentence = (words: number, last = "stop") => `${"word ".repeat(words - 1)}${last}`

describe("captions with marks", () => {
  it("cuts where sentences end, a brief one with the next", () => {
    const cutter = createCutter(
      spoken("We asked the engineers. No. They had said no to us. | Then what?"),
    )

    expect(textsOf(cutter)).toEqual([
      "We asked the engineers.",
      "No. They had said no to us.",
      "Then what?",
    ])
    cutter.askAbout(0, 60_000)
    expect(answerByWord).not.toHaveBeenCalled()
  })

  it("cuts a brief sentence with the one before where it cannot go with the next", () => {
    const before = `${"word ".repeat(18)}end.`
    const full = `${"word ".repeat(19)}end.`
    const cutter = createCutter(spoken(`We walked all day. Right? | ${before} No. ${full}`))

    expect(textsOf(cutter)).toEqual(["We walked all day. Right?", `${before} No.`, full])
  })

  it("breaks a long sentence with no mark to go by between two cues", () => {
    const phrases = ["今天我们来聊一聊咖啡机", "很多朋友问我第一台", "应该怎么选？"]
    const cutter = new CaptionCutter({
      fragments: phrases.map((text, i) => ({ text, start: i * 2000, end: i * 2000 + 2000 })),
      language: "zh",
      cut: "short",
    })

    expect(textsOf(cutter)).toEqual([phrases[0], phrases.slice(1).join("")])
  })

  it("breaks a long sentence where a clause ends, and keeps it whole in the other cut", () => {
    const text =
      "We had waited for the boat since early in the morning, and when it came at last there was no room left on it."
    const cutter = createCutter(spoken(text))

    expect(textsOf(cutter)).toEqual([
      "We had waited for the boat since early in the morning,",
      "and when it came at last there was no room left on it.",
    ])
    expect(cutter.lines.map((line) => line.isContinued)).toEqual([true, undefined])

    const onLinesChange = vi.fn<NonNullable<CaptionCutter["onLinesChange"]>>()
    cutter.onLinesChange = onLinesChange
    cutter.setCut("whole")
    expect(textsOf(cutter)).toEqual([text])
    expect(onLinesChange).toHaveBeenCalledExactlyOnceWith({ isAsked: true })
    expect(answerByWord).not.toHaveBeenCalled()
  })

  it("asks only about a long sentence with no place to break", async () => {
    const long = `${"word ".repeat(13)}pause ${"word ".repeat(13)}end.`
    const cutter = createCutter(spoken(`Here it comes now. ${long} That was the end of it.`))

    cutter.askAbout(0, 1000)
    expect(answerByWord).not.toHaveBeenCalled()
    cutter.askAbout(3000, 4000)
    await vi.waitFor(() => expect(textsOf(cutter)[1]!.endsWith("pause")).toBe(true))

    expect(answerByWord).toHaveBeenCalledOnce()
    expect(answerByWord.mock.lastCall![0].join("").trim()).toBe(long)
    expect(textsOf(cutter)).toEqual([
      "Here it comes now.",
      `${"word ".repeat(13)}pause`,
      `${"word ".repeat(13)}end.`,
      "That was the end of it.",
    ])
  })
})

describe("captions without marks", () => {
  // 340 words of 400 ms: two stretches.
  const track = spoken(Array.from({ length: 34 }, () => sentence(10)).join(" "))

  it("ends its lines where cues end, until the AI answers", () => {
    // As people write Chinese, Thai or Japanese captions: a phrase a cue, and no marks.
    const cues = [
      "大家好欢迎回到我的频道",
      "今天我们来聊一聊咖啡机",
      "很多朋友问我第一台应该怎么选",
      "其实预算并不是最重要的",
      "先想清楚你平时喝什么",
      "如果只喝美式一台滴滤机就够了",
    ]
    const cutter = new CaptionCutter({
      fragments: cues.map((text, i) => ({ text, start: i * 2000, end: i * 2000 + 2000 })),
      language: "zh",
      cut: "short",
    })

    expect(textsOf(cutter)).toEqual([cues[0]! + cues[1]!, cues[2]! + cues[3]!, cues[4]! + cues[5]!])
  })

  it("breaks a cue too long for a line", () => {
    const cutter = createCutter([{ text: "word ".repeat(50), start: 0, end: 20_000 }])

    expect(Math.max(...textsOf(cutter).map((text) => text.split(" ").length))).toBeLessThanOrEqual(
      20,
    )
  })

  it("asks about each two minutes once, with the words around them", async () => {
    const cutter = createCutter(track)
    const before = cutter.lines

    cutter.askAbout(0, 30_000)
    cutter.askAbout(0, 60_000)
    expect(answerByWord).toHaveBeenCalledOnce()
    expect(answerByWord.mock.lastCall![0]).toHaveLength(330)
    expect(cutter.lines).toBe(before)

    await vi.waitFor(() => expect(textsOf(cutter)[0]).toBe(sentence(10)))
    expect(textsOf(cutter).slice(0, 30)).toEqual(Array.from({ length: 30 }, () => sentence(10)))

    cutter.askAbout(110_000, 130_000)
    expect(answerByWord).toHaveBeenCalledTimes(2)
    await vi.waitFor(() =>
      expect(textsOf(cutter)).toEqual(Array.from({ length: 34 }, () => sentence(10))),
    )
    cutter.askAbout(0, 200_000)
    cutter.setCut("whole")
    expect(answerByWord).toHaveBeenCalledTimes(2)
  })

  it("takes the sentence two stretches meet in whole", async () => {
    // The first two minutes end after 300 words, in the middle of the 43rd sentence.
    const cutter = createCutter(spoken(Array.from({ length: 50 }, () => sentence(7)).join(" ")))

    cutter.askAbout(0, 30_000)

    await vi.waitFor(() =>
      expect(textsOf(cutter).slice(0, 43)).toEqual(Array.from({ length: 43 }, () => sentence(7))),
    )
    expect(textsOf(cutter)[43]).not.toBe(sentence(7))
  })

  it("stays cut by our own rules when the AI fails, and asks again only once told to", async () => {
    const askAi = vi.fn<typeof cutByWord>(cutByWord).mockRejectedValueOnce(new Error("quota"))
    const cutter = createCutter(track, askAi)
    const before = cutter.lines

    cutter.askAbout(0, 30_000)
    await vi.waitFor(() => expect(askAi).toHaveBeenCalledOnce())
    await Promise.resolve()
    cutter.askAbout(0, 30_000)
    expect(askAi).toHaveBeenCalledOnce()
    expect(cutter.lines).toBe(before)

    cutter.forgetFailures()
    cutter.askAbout(0, 30_000)
    expect(askAi).toHaveBeenCalledTimes(2)
  })

  it("has the whole track cut before a download, as far as the AI answers", async () => {
    const askAi = vi.fn<typeof cutByWord>(cutByWord).mockRejectedValueOnce(new Error("busy"))
    const cutter = createCutter(track, askAi)

    await cutter.askAboutAll(() => {})

    expect(askAi).toHaveBeenCalledTimes(2)
    expect(textsOf(cutter).at(-1)).toBe(sentence(10))
    expect(textsOf(cutter).join(" ").split(" ")).toHaveLength(340)
  })
})

it("finds the whole sentence of a line, and only what is known of it", () => {
  const [first, second, third, ...rest] = createCutter(
    spoken(`${"word ".repeat(18)}here, ${"word ".repeat(12)}end. A next sentence of its own.`),
  ).lines
  expect(rest).toEqual([])

  expect(findSentenceLines([first!, second!, third!], second!)).toEqual([first, second])
  expect(findSentenceLines([first!, second!, third!], third!)).toEqual([third])
  const gone = { text: "gone", start: 0, end: 1 }
  expect(findSentenceLines([first!, second!, third!], gone)).toEqual([gone])
})
