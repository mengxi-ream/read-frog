import { describe, expect, it } from "vitest"
import { getTextLength } from "@/utils/subtitles/utils"
import { retimeCuesFromFragments } from "../ai-segmentation"
import { isCutInsideClause, limitCueLength, splitIntoLines } from "../cue-length"

/** One fragment per word, 300 ms each, as word-level captions come. */
function wordFragments(text: string) {
  return text
    .split(" ")
    .map((word, index) => ({ text: word, start: index * 300, end: (index + 1) * 300 }))
}

describe("limitCueLength", () => {
  it("cuts a cue the model left too long where a clause starts, at the time that word is spoken", () => {
    const spoken =
      "we spent most of the first winter repairing the roof of the old barn and by the time spring came around there was nothing left in the budget for seeds"
    const fragments = wordFragments(spoken)
    const cues = limitCueLength([{ text: `W${spoken.slice(1)}.`, start: 0, end: 9_000 }], fragments)

    expect(cues.map((cue) => cue.text)).toEqual([
      "We spent most of the first winter repairing the roof of the old barn",
      "and by the time spring came around there was nothing left in the budget for seeds.",
    ])
    expect(retimeCuesFromFragments(cues, fragments)?.map(({ start, end }) => [start, end])).toEqual(
      [
        [0, 14 * 300],
        [14 * 300, 30 * 300],
      ],
    )
  })

  it("keeps cutting until no cue is too long, also without punctuation or known words", () => {
    const spoken = Array.from({ length: 100 }, (_, index) => `ord${index}`).join(" ")

    const cues = limitCueLength([{ text: spoken, start: 0, end: 30_000 }], wordFragments(spoken))

    expect(cues.map((cue) => cue.text).join(" ")).toBe(spoken)
    expect(Math.max(...cues.map((cue) => getTextLength(cue.text, false)))).toBeLessThanOrEqual(24)
  })

  it("leaves a long caption whole, as nothing says when a word inside it is spoken", () => {
    const text =
      "ちょっと向こうの柱をやって、あとは雑魚を縛ったら、そのまま奥まで進んでもらって、最後に全員で集まりましょう。"
    const cue = { text, start: 0, end: 3_000 }

    expect(limitCueLength([cue], [cue])).toEqual([cue])
  })

  it("leaves the mark that opens or closes a long caption on its line", () => {
    const text = `>> ${Array.from({ length: 27 }, (_, index) => `ord${index}`).join(" ")} ♪`
    const fragments = [
      { text: "Good evening.", start: 1_000, end: 3_000 },
      { text, start: 8_000, end: 16_000 },
      { text: "Thank you.", start: 21_000, end: 22_000 },
    ]
    // Each cue where the last one ended, as models time them.
    const cues = [
      { text: "Good evening.", start: 1_000, end: 3_000 },
      { text, start: 3_000, end: 16_000 },
      { text: "Thank you.", start: 16_000, end: 17_000 },
    ]

    expect(retimeCuesFromFragments(limitCueLength(cues, fragments), fragments)).toEqual(fragments)
  })

  it("shares out a long cue's own time when the model changed the words", () => {
    const cues = limitCueLength(
      [
        {
          text: "The old barn's roof took us most of the winter to repair, and once spring had come there was no money left for the seeds we needed.",
          start: 1_000,
          end: 9_000,
        },
      ],
      wordFragments("we spent the winter on the roof"),
    )

    expect(cues.map((cue) => cue.text)).toEqual([
      "The old barn's roof took us most of the winter to repair,",
      "and once spring had come there was no money left for the seeds we needed.",
    ])
    expect(cues[0]!.start).toBe(1_000)
    expect(cues[0]!.end).toBe(cues[1]!.start)
    expect(cues[1]!.end).toBe(9_000)
  })

  it.each([
    [
      "Chinese, by characters",
      "很多人在学习外语的时候总是觉得自己的听力跟不上所以每天都要坚持花一点时间去听真正的对话哪怕一开始只能听懂三成也没有关系",
      46,
    ],
    [
      "Korean, by characters with the spaces",
      "많은 사람들이 외국어를 배울 때 듣기가 어렵다고 느끼기 때문에 매일 조금씩 시간을 내서 실제 대화를 들어 보는 것이 정말 중요하다고 생각합니다",
      46,
    ],
    [
      "Thai, by characters of a narrower script",
      "หลายคนรู้สึกว่าการฟังภาษาต่างประเทศเป็นเรื่องยากดังนั้นเราควรใช้เวลาฟังบทสนทนาจริงทุกวันแม้ว่าในตอนแรกจะเข้าใจเพียงเล็กน้อยก็ไม่เป็นไรเพราะเราจะค่อยค่อยดีขึ้น",
      122,
    ],
  ])("tells the limit from the script: %s", (_name, text, longest) => {
    const cues = limitCueLength([{ text, start: 0, end: 20_000 }], wordFragments("other words"))

    expect(text.length).toBeGreaterThan(longest)
    expect(cues.length).toBeGreaterThan(1)
    expect(Math.max(...cues.map((cue) => cue.text.length))).toBeLessThanOrEqual(longest)
  })

  it("does not hold an English line to the Chinese limit for a Chinese word in it", () => {
    const text = "the word 你好 is what you say to greet somebody you have just met in the street"

    expect(limitCueLength([{ text, start: 0, end: 6_000 }], [])).toHaveLength(1)
  })
})

describe("splitIntoLines", () => {
  it.each([
    [
      "He spent a long time last night explaining to everybody in the room the policies of the U.S. government on trade and farming and on fishing rights too",
      "U.S. government",
    ],
    [
      "The nurse who was working on that floor for most of the night told us that Dr. Smith had already gone home to sleep for a few hours",
      "Dr. Smith",
    ],
    [
      "She had been reading aloud to the children every evening that whole winter from a book by J. K. Rowling before the lights went out again",
      "J. K. Rowling",
    ],
    [
      "They had been waiting outside the old theatre since six in the morning just to see (Prof. Smith and his brother walk past them without a single word",
      "Prof. Smith",
    ],
  ])("does not take an abbreviation for the end of a clause: %s", (text, phrase) => {
    const lines = splitIntoLines(text.split(/(?<= )/)).map((line) => line.join(""))

    expect(lines.length).toBeGreaterThan(1)
    expect(lines.filter((line) => line.includes(phrase))).toHaveLength(1)
  })

  it("does not part a number from the Thai word it counts", () => {
    // The number ends at the middle of the line, where a cut is otherwise best.
    const around = Array.from({ length: 16 }, () => "ภาษา")

    const lines = splitIntoLines([...around, "2024 ", "คน", ...around])

    expect(lines.length).toBeGreaterThan(1)
    expect(lines.map((line) => line.at(-1))).not.toContain("2024 ")
  })
})

describe("isCutInsideClause", () => {
  it.each([
    ["Armenian", "է։ ", "Սա"],
    ["Ethiopic", "ነው፧ ", "ይህ"],
    ["Hindi", "है। ", "यह"],
    ["Tibetan", "ཡིན།", "འདི"],
    ["a closing quote", "done.” ", "Then"],
    ["a plain no", "no. ", "Then"],
    ["a number and a unit", "4K. ", "The"],
    ["degrees", "40°C. ", "The"],
    ["French, elided", "c'est. ", "On"],
    ["French", "est. ", "On"],
    ["French, a teacher", "prof. ", "On"],
    ["Polish", "co. ", "Ale"],
    ["the word I", "I. ", "Then"],
    ["one Korean syllable", "네. ", "그럼"],
  ])("lets a line end after a sentence: %s", (_name, before, after) => {
    expect(isCutInsideClause(before, after)).toBe(false)
  })
})
