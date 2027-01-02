import type { SubtitlesFragment } from "../../types"
import type { WordCut } from "../segmentation-answer"
import { describe, expect, it, vi } from "vitest"
import { CaptionCutter } from "../caption-cutter"
import { findSentenceLines } from "../caption-lines"
import { readSegmentationAnswer } from "../segmentation-answer"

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
    const before = `Word ${"word ".repeat(17)}end.`
    const full = `Word ${"word ".repeat(18)}end.`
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

  it("keeps each line of a song on a line of its own", () => {
    const song = ["♪ Walking down the empty road ♪", "♪ my shadow by my side ♪", "♪ all night ♪"]
    const cutter = new CaptionCutter({
      fragments: ["That was the news.", ...song, "And now the weather."].map((text, i) => ({
        text,
        start: i * 3000,
        end: i * 3000 + 3000,
      })),
      language: "en",
      cut: "whole",
    })

    expect(textsOf(cutter)).toEqual(["That was the news.", ...song, "And now the weather."])
  })

  it("takes the sentences the AI sees where only the questions have their mark", async () => {
    // Many Chinese and Japanese captions write "？" and "！" and leave out "。".
    const cues = ["這裡面有一張牌", "這是一張交通卡", "可以在捷運上使用", "你要不要試試看呢？"]
    const answer = "這裡面有一張牌。\n這是一張交通卡。\n可以在捷運上使用。\n你要不要試試看呢？"
    const cutter = new CaptionCutter({
      fragments: cues.map((text, i) => ({ text, start: i * 2000, end: i * 2000 + 2000 })),
      language: "zh-TW",
      cut: "whole",
      askAi: async (words) => readSegmentationAnswer(words, answer)!,
    })
    expect(textsOf(cutter)).toEqual([cues.join("")])

    cutter.askAbout(0, 1000)

    await vi.waitFor(() => expect(textsOf(cutter)).toEqual(answer.split("\n")))
  })

  it("leaves the marks as they are where the AI sees one sentence", async () => {
    const text = `${"word ".repeat(13)}pause ${"word ".repeat(13)}end.`
    const askAi = async (words: string[]) =>
      (await cutByWord(words)).map((cut) =>
        cut.isPause ? { ...cut, text: cut.text.replace("pause", "Pause,") } : cut,
      )
    const cutter = createCutter(spoken(text), vi.fn<typeof cutByWord>(askAi))

    cutter.askAbout(0, 1000)

    await vi.waitFor(() => expect(textsOf(cutter)[0]!.endsWith("pause")).toBe(true))
    expect(textsOf(cutter).join(" ")).toBe(text)
  })

  it("breaks no line after the full stop of a number", async () => {
    const cutter = createCutter(
      spoken(`${"word ".repeat(12)}am 3 oktober ${"word ".repeat(10)}stop`),
      vi.fn<typeof cutByWord>(async (words) =>
        (await cutByWord(words)).map((cut) => ({ ...cut, text: cut.text.replace("3", "3.") })),
      ),
    )

    cutter.askAbout(0, 1000)

    await vi.waitFor(() => expect(textsOf(cutter).join(" ")).toContain("am 3. oktober"))
    expect(textsOf(cutter)).toHaveLength(2)
    expect(textsOf(cutter).some((text) => text.endsWith("3."))).toBe(false)
  })

  it("asks only about a long sentence with no place to break", async () => {
    const long = `Word ${"word ".repeat(12)}pause ${"word ".repeat(13)}end.`
    const cutter = createCutter(spoken(`Here it comes now. ${long} That was the end of it.`))

    cutter.askAbout(0, 1000)
    expect(answerByWord).not.toHaveBeenCalled()
    cutter.askAbout(3000, 4000)
    await vi.waitFor(() => expect(textsOf(cutter)[1]!.endsWith("pause")).toBe(true))

    expect(answerByWord).toHaveBeenCalledOnce()
    expect(answerByWord.mock.lastCall![0].join("").trim()).toBe(long)
    expect(textsOf(cutter)).toEqual([
      "Here it comes now.",
      `Word ${"word ".repeat(12)}pause`,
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

  it("stays cut by our own rules when the AI fails, and asks again on a return or when told to", async () => {
    const askAi = vi.fn<typeof cutByWord>().mockRejectedValue(new Error("quota"))
    const cutter = createCutter(track, askAi)
    const before = cutter.lines
    const askAt = async (seconds: number) => {
      cutter.askAbout(seconds * 1000, seconds * 1000 + 10_000)
      await Promise.resolve()
      return askAi.mock.calls.length
    }

    expect(await askAt(0)).toBe(1)
    // Steps inside the same two minutes, and the video playing on through them.
    for (const seconds of [5, 10, 5, 60, 100]) expect(await askAt(seconds)).toBe(1)
    expect(cutter.lines).toBe(before)

    expect(await askAt(125)).toBe(2)
    expect(await askAt(30)).toBe(3)

    cutter.forgetFailures()
    expect(await askAt(30)).toBe(4)
  })

  it("goes back to our own cut once turned off, and has the AI's again once on", async () => {
    const cutter = createCutter(track)
    const own = cutter.lines
    cutter.askAbout(0, 30_000)
    await vi.waitFor(() => expect(textsOf(cutter)[0]).toBe(sentence(10)))
    const byAi = cutter.lines

    cutter.setCut("off")
    expect(cutter.lines).toEqual(own)
    cutter.setCut("short")
    expect(cutter.lines).toEqual(byAi)
    expect(answerByWord).toHaveBeenCalledOnce()
  })

  it("shows nothing of an answer that comes once it is turned off", async () => {
    const answer = Promise.withResolvers<WordCut[]>()
    const askAi = vi.fn<typeof cutByWord>().mockReturnValue(answer.promise)
    const cutter = createCutter(track, askAi)
    const own = cutter.lines
    cutter.askAbout(0, 30_000)
    cutter.setCut("off")
    const onLinesChange = vi.fn<NonNullable<CaptionCutter["onLinesChange"]>>()
    cutter.onLinesChange = onLinesChange

    answer.resolve(await cutByWord(askAi.mock.lastCall![0]))
    await new Promise((resolve) => setTimeout(resolve))

    expect(onLinesChange).not.toHaveBeenCalled()
    expect(cutter.lines).toEqual(own)
    cutter.setCut("short")
    expect(textsOf(cutter)[0]).toBe(sentence(10))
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

it("takes what comes after a silence for another sentence", () => {
  const { lines } = createCutter(spoken("Chapter one of this book | She opened the door."))

  expect(lines.map((line) => findSentenceLines(lines, line))).toEqual(lines.map((line) => [line]))
})

it("gives a line alone where its sentence is too long to be one", () => {
  const sentenceLinesOf = (words: number) => {
    const { lines } = createCutter(spoken(sentence(words, "end.")))
    return findSentenceLines(lines, lines[1]!).length
  }

  expect(sentenceLinesOf(60)).toBeGreaterThan(2)
  expect(sentenceLinesOf(61)).toBe(1)
})
