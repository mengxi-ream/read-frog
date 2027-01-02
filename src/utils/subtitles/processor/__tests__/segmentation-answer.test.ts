import { describe, expect, it } from "vitest"
import { toCaptionWords } from "../caption-words"
import { readSegmentationAnswer } from "../segmentation-answer"

const wordsOf = (captions: string) =>
  toCaptionWords([{ text: captions, start: 0, end: 10_000 }]).map((word) => word.text)

/** The cuts the way the model writes them, so that a whole answer reads at a glance. */
function read(captions: string, answer: string): string | null {
  const cuts = readSegmentationAnswer(wordsOf(captions), answer)
  return (
    cuts
      ?.map(({ text, endsSentence, isPause }) =>
        endsSentence ? `${text.trimEnd()}\n` : isPause ? `${text.trimEnd()} / ` : text,
      )
      .join("")
      .trim() ?? null
  )
}

describe("readSegmentationAnswer", () => {
  it("takes the marks, the capitals, the sentences and the pauses", () => {
    const answer = "So I asked LRO / why it waited.\nWas it cold?"

    expect(read("so i asked LRO why it waited was it cold", answer)).toBe(answer)
  })

  it("keeps our words where the answer has others", () => {
    expect(
      read(
        "we was waiting for the boat all day long and then it came",
        "We were waiting / for the boat all day long.\nAnd then it came.",
      ),
    ).toBe("We was waiting / for the boat all day long.\nAnd then it came.")
  })

  it("keeps capitals the answer has written small", () => {
    expect(read("the LRO data is good", "The Lro data is good.")).toBe("The LRO data is good.")
  })

  it("puts no second mark after a word that has one", () => {
    expect(read("the solar system – it is big", "The solar system: it is big.")).toBe(
      "The solar system: it is big.",
    )
  })

  it("ends a sentence at the end of a line where the language has no mark for it", () => {
    expect(read("ฉันชอบอ่านหนังสือเขาชอบดูหนัง", "ฉันชอบ / อ่านหนังสือ\nเขาชอบดูหนัง")).toBe(
      "ฉันชอบ / อ่านหนังสือ\nเขาชอบดูหนัง",
    )
  })

  it("takes the end of a line after a comma for a pause", () => {
    expect(read("when it rained we stayed in", "When it rained,\nwe stayed in.")).toBe(
      "When it rained, / we stayed in.",
    )
  })

  it("leaves no space after a mark in Chinese", () => {
    expect(read("今天下雨 我们没出门", "今天下雨，我们没出门。")).toBe("今天下雨，我们没出门。")
  })

  it.each([
    ["something else", "Sorry, I cannot help with that request today."],
    ["a translation", "我们等了一整天的船，然后它来了。"],
    ["nothing", ""],
  ])("refuses an answer that is %s", (_name, answer) => {
    expect(read("we was waiting for the boat all day long and then it came", answer)).toBeNull()
  })

  it("refuses an answer that leaves a long text uncut", () => {
    const captions = Array.from({ length: 130 }, (_, index) => `ord${index}`).join(" ")

    expect(read(captions, captions)).toBeNull()
  })
})
