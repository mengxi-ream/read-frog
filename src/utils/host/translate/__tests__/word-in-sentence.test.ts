import { describe, expect, it } from "vitest"
import { putWordInSentence, takeWordFromSentence } from "../word-in-sentence"

describe("putWordInSentence", () => {
  it("puts the word in the only quotes of its sentence, and alone on a second line", () => {
    expect(
      putWordInSentence("suit", { before: ' She said "drop\n the ', after: '" and left. ' }),
    ).toBe("She said drop the “suit” and left.\nsuit")
  })

  it("drops the single quotes of the sentence, also around the word, but no apostrophe", () => {
    expect(
      putWordInSentence("suit", {
        before: "The students’ ‘so-called ",
        after: "’ didn't fit the 'half-baked' rules.",
      }),
    ).toBe("The students’ so-called “suit” didn't fit the half-baked rules.\nsuit")
    expect(putWordInSentence("smart", { before: "A ‘", after: "’ home." })).toBe(
      "A “smart” home.\nsmart",
    )
  })

  it("leaves alone what is no word, has quotes of its own, or no sentence around it", () => {
    const around = { before: "It was ", after: " to all." }
    expect(putWordInSentence("a thing that was, in the end, plain", around)).toBeNull()
    expect(putWordInSentence("so-called “art”", around)).toBeNull()
    expect(putWordInSentence("suit", { before: "“", after: "”." })).toBeNull()
  })
})

describe("takeWordFromSentence", () => {
  it.each([
    ["Chinese", "这起“诉讼”被撤销了。\n西装", "诉讼"],
    ["Japanese", "その「訴訟」は取り下げられた。\nスーツ", "訴訟"],
    ["German", "Die „Klage“ wurde fallen gelassen.\nAnzug", "Klage"],
    ["French", "La « plainte » a été abandonnée.\ncostume", "plainte"],
    ["Korean", "그 '소송'은 취하되었다.\n정장", "소송"],
    ["Chinese next to a title", "《清洁河流法》“遏制”了倾倒。\n路边", "遏制"],
    ["Korean next to a title", "『종의 기원』은 큰 '논쟁'을 불렀다.\n인수", "논쟁"],
    [
      "German, for a word that takes more there",
      "Man kann vieles „in einen Topf werfen“.\nZusammenzusetzen",
      "in einen Topf werfen",
    ],
  ])("reads the quotes of %s", (_language, answer, word) => {
    expect(takeWordFromSentence(answer)).toBe(word)
  })

  it.each([
    ["claim", "Korean", "'그건 대담한 주장'이다,라고 편집장은 말했다.\n주장", "주장"],
    ["slogan", "German", "Der „Slogan weniger ist mehr“ hat verloren.\nSlogan", "Slogan"],
    [
      "afford",
      "Russian",
      "«Мы не можем позволить себе еще одну задержку», — предупредил министр.\nпозволить",
      "позволить",
    ],
    ["claim", "Japanese", "「それは大胆な主張ですね」と編集者は言った。\n請求", "請求"],
  ])(
    "takes %s alone in %s, where the quotes are around what it is in",
    (_word, _language, answer, alone) => {
      expect(takeWordFromSentence(answer)).toBe(alone)
    },
  )

  it.each([
    ["no quotes", "这起诉讼被撤销了。\n西装"],
    ["more than one pair", "“他”说“诉讼”没了。\n西装"],
    ["a title, which has marks of its own in Chinese", "西装，《清洁河流法》没有提到。\n西装"],
    ["a title in Japanese", "『種の起源』は訴訟に触れていない。\n西装"],
    ["apostrophes, which are no quotes", "L'avocat n'a rien dit.\n西装"],
    ["a clause in the quotes", "“诉讼被撤销了，他说”。\n西装"],
    ["one line only", "西装"],
  ])("falls back on the word alone for %s", (_case, answer) => {
    expect(takeWordFromSentence(answer)).toBe("西装")
  })
})
