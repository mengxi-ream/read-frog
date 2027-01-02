import { describe, expect, it } from "vitest"
import { toCaptionWords } from "../caption-words"
import { readSegmentationAnswer } from "../segmentation-answer"

const wordsOf = (captions: string) =>
  toCaptionWords([{ text: captions, start: 0, end: 10_000 }], "en").map((word) => word.text)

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
    expect(read("मैं कलाकार था | मैं लिखता था", "मैं कलाकार था।\nमैं लिखता था।")).toBe(
      "मैं कलाकार था।\nमैं लिखता था।",
    )
  })

  it.each([
    ["in a quote", "「行こう！」と彼は言った", "「行こう！」と彼は言った。"],
    ["in a quote that had none", "「行こう」 と彼は言った", "「行こう！」と彼は言った。"],
    ["after a quote", "彼は「行こう」 と", "彼は「行こう」。と"],
    ["before a space and a quote", "« Tu viens ? » dit il", "« Tu viens ? » dit il."],
    ["in an English quote", '"wait," she said', '"Wait," she said.'],
  ])("writes a mark once, where the answer has it: %s", (_name, captions, answer) => {
    expect(read(captions, answer)?.replaceAll("\n", "")).toBe(answer)
  })

  it("leaves a word its own full stop", () => {
    expect(read("we use .NET for the back end", "We use .NET for the back end.")).toBe(
      "We use .NET for the back end.",
    )
  })

  it("goes on after a question in a quote inside a line", () => {
    const answer = "「明日は晴れるの？」と妹が / 聞いた。"

    expect(read("「明日は晴れるの」と妹が聞いた", answer)).toBe(answer)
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

  it("reads captions that write an accent as a character of its own", () => {
    const answer = "Hôm nay trời mưa, / chúng tôi ở nhà.\nNgày mai thì sao?"

    expect(read("hôm nay trời mưa chúng tôi ở nhà ngày mai thì sao".normalize("NFD"), answer)).toBe(
      answer,
    )
  })

  it.each([
    ["the full stop of a number", "am 3. Oktober war ich da.\nDann kam er."],
    ["the full stop of a Roman number", "Birlikte, / II. Dünya Savaşı sona erdi.\nSonra barış."],
    ["the dots of someone who stops to think", "I think they... there is no light.\nIt is dark."],
  ])("goes on after %s inside a line", (_name, answer) => {
    expect(read(answer.replace(/\.+ (?=\p{Lu}|t)|[./,\n]+ ?/gu, " ").toLowerCase(), answer)).toBe(
      answer,
    )
  })

  it("ends a sentence at a mark inside a line too, in Georgian with its small letters alone", () => {
    expect(read("good morning i am going", "Good morning. I am going.")).toBe(
      "Good morning.\nI am going.",
    )
    expect(read("დილა მშვიდობისა მე მივდივარ", "დილა მშვიდობისა. მე მივდივარ.")).toBe(
      "დილა მშვიდობისა.\nმე მივდივარ.",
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

  it("takes a slash right after a mark for a pause", () => {
    const cuts = readSegmentationAnswer(wordsOf("今天下雨 我们没出门"), "今天下雨，/ 我们没出门。")

    expect(cuts!.filter((cut) => cut.isPause).map((cut) => cut.text)).toEqual(["下雨，"])
  })

  describe("a sentence of more than 120 words", () => {
    const numbered = (count: number) => Array.from({ length: count }, (_, i) => `ord${i + 1}`)
    /** The words again, with a pause after some of them. */
    const withPauses = (words: string[], ...after: number[]) =>
      words.map((word, i) => (after.includes(i + 1) ? `${word} /` : word)).join(" ")
    const endsOf = (count: number, answer: string) =>
      readSegmentationAnswer(wordsOf(numbered(count).join(" ")), answer)?.flatMap((cut, i) =>
        cut.endsSentence ? [i + 1] : [],
      ) ?? null

    it("ends at the last pause in it", () => {
      const words = numbered(170)

      expect(endsOf(170, `${withPauses(words, 40, 100, 130)}.`)).toEqual([100, 170])
      // One of just 120 words is left whole.
      expect(endsOf(120, `${withPauses(numbered(120), 40, 100)}.`)).toEqual([120])
    })

    it("ends again where what is left is too long as well", () => {
      expect(endsOf(300, `${withPauses(numbered(300), 50, 110, 150, 220, 280)}.`)).toEqual([
        110, 220, 300,
      ])
    })

    it("makes the answer one to refuse only where it has no pause", () => {
      const words = numbered(130)

      expect(endsOf(130, words.join(" "))).toBeNull()
      // The pause belongs to the sentence before.
      expect(endsOf(150, withPauses(numbered(150), 10).replace("ord20", "ord20."))).toBeNull()
    })
  })
})
