import type { SubtitlesFragment } from "../../types"
import { describe, expect, it } from "vitest"
import { cutWordsLikeCues, splitCuesIntoWords } from "../recut"

/** What the cues become when the model answers with these lines. */
function recut(cues: SubtitlesFragment[], answer: string[]) {
  return cutWordsLikeCues(
    splitCuesIntoWords(cues),
    answer.map((text) => ({ text, start: 0, end: 1 })),
  )
}

/** Cues of 4 s each, one after another. */
const lines = (cueTexts: string[]) =>
  cueTexts.map((text, index) => ({ text, start: index * 4_000, end: (index + 1) * 4_000 }))

const texts = (cues: SubtitlesFragment[] | null) => cues?.map((cue) => cue.text)

// Cut by the AI subtitles server, which fills a cue to its width: Featurebase #4505.
const FARM_CUES = [
  {
    text: "although the special feature of the wilderness farm can technically be replicated",
    start: 108_720,
    end: 112_560,
  },
  { text: "later on in the game.", start: 112_560, end: 113_760 },
]
const FARM_SENTENCE =
  "although the special feature of the wilderness farm can technically be replicated later on in the game."
const KIDS_CUES = [
  {
    text: "Because it would be really odd if our kids got to grow up and the rest of the kids",
    start: 203_440,
    end: 207_520,
  },
  {
    text: "in the valley were sort of Peter Panned and stuck being kids.",
    start: 207_520,
    end: 211_320,
  },
]

describe("cutWordsLikeCues", () => {
  it("joins a sentence the server cut in two, with the time of both cues", () => {
    expect(recut(FARM_CUES, [FARM_SENTENCE])).toEqual([
      { text: FARM_SENTENCE, start: 108_720, end: 113_760 },
    ])
  })

  it("joins it all the same when the model cuts it in the middle of a phrase", () => {
    expect(
      texts(
        recut(FARM_CUES, [
          "Although the special feature of the",
          "wilderness farm can technically be replicated later on in the game.",
        ]),
      ),
    ).toEqual([FARM_SENTENCE])
  })

  it("cuts a sentence too long for one cue where a clause starts", () => {
    const whole = KIDS_CUES.map((cue) => cue.text).join(" ")
    const cues = recut(KIDS_CUES, [whole])!

    expect(texts(cues)).toEqual([
      "Because it would be really odd if our kids got to grow up",
      "and the rest of the kids in the valley were sort of Peter Panned and stuck being kids.",
    ])
    // The cut falls inside the first cue, so its time is an estimate from the length before it.
    expect(cues[0]!.end).toBe(cues[1]!.start)
    expect(cues[0]!.end).toBeGreaterThan(205_500)
    expect(cues[0]!.end).toBeLessThan(207_000)
  })

  it("cuts it where the model did when several places read alike", () => {
    // No clause starts and no word leans on the next: nearer the middle is all that tells them apart.
    const words = Array.from({ length: 30 }, (_, index) => `ord${index}`)
    const answer = [words.slice(0, 11).join(" "), words.slice(11).join(" ")]

    expect(texts(recut(lines([words.join(" ")]), answer))).toEqual(answer)
  })

  it("neither repeats what the model said twice nor loses what it left out", () => {
    const cues = recut(
      [
        ...FARM_CUES,
        { text: "We might get an even larger farm.", start: 113_760, end: 116_000 },
        { text: "This is all speculation, of course.", start: 116_000, end: 118_000 },
      ],
      [
        "Although the special feature of the wilderness farm.",
        FARM_SENTENCE,
        "We might get an even farm.",
        "This is all speculation, of course.",
      ],
    )

    expect(texts(cues)).toEqual([
      FARM_SENTENCE,
      "We might get an even larger farm.",
      "This is all speculation, of course.",
    ])
  })

  it("never joins across a pause", () => {
    const [head, tail] = FARM_CUES as [SubtitlesFragment, SubtitlesFragment]
    const afterPause = { ...tail, start: tail.start + 1_200, end: tail.end + 1_200 }

    expect(recut([head, afterPause], [FARM_SENTENCE])).toEqual([head, afterPause])
  })

  it("does not take the cuts of an answer in other words", () => {
    expect(
      recut(FARM_CUES, ["尽管荒野农场的特色功能", "在技术上可以在游戏后期被复制。"]),
    ).toBeNull()
  })

  it.each([
    [
      "Chinese",
      ["很多人在学习外语的时候总是觉得自己的", "听力跟不上。其实原因很简单。"],
      ["很多人在学习外语的时候总是觉得自己的听力跟不上。", "其实原因很简单。"],
    ],
    [
      "Japanese",
      ["毎日少しずつ聞いていると、だんだん話の流れが", "わかるようになってくるはずです。"],
      ["毎日少しずつ聞いていると、だんだん話の流れがわかるようになってくるはずです。"],
    ],
    [
      "Chinese with Latin words",
      ["这个网站是用 React", "Native 做的。"],
      ["这个网站是用 React Native 做的。"],
    ],
  ])("puts a space only where the script has one: %s", (_name, cues, answer) => {
    expect(texts(recut(lines(cues), answer))).toEqual(answer)
  })

  it.each([
    ["Hindi", ["यह पहला वाक्य है।", "यह दूसरा वाक्य है।"]],
    ["Burmese", ["ဒါက ပထမ စာကြောင်း ဖြစ်တယ်။", "ဒါက ဒုတိယ စာကြောင်း ဖြစ်တယ်။"]],
    // Thai has no mark for the end of a sentence: only the model can tell.
    ["Thai", ["วันนี้อากาศดีมาก", "เราจะไปเดินเล่นที่สวน"]],
    ["Thai after a number", ["เรื่องนี้เกิดขึ้นในปี 2024", "เราไปดูกันต่อเลยครับ"]],
    ["Lao after an English word", ["ມື້ນີ້ພວກເຮົາຈະໃຊ້ YouTube", "ພວກເຮົາໄປເບິ່ງກັນເລີຍ"]],
    ["English after a number and a unit", ["It was all shot in 4K.", "The files are huge."]],
    ["French", ["Personne ne sait où il est.", "On va le découvrir."]],
  ])("keeps apart the sentences the model kept apart: %s", (_name, sentences) => {
    expect(texts(recut(lines(sentences), sentences))).toEqual(sentences)
  })
})
