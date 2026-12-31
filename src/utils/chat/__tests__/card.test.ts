import type { ChatCard } from "../types"
import { describe, expect, it } from "vitest"
import { cardAnswerText, cardRunText } from "../card"

const translation: ChatCard = {
  source: { kind: "translation" },
  name: "Translation",
  targetCode: "zh-Hans",
  selection: "consolidates",
  answer: "巩固",
  provider: "Microsoft Translator",
}

const dictionary: ChatCard = {
  source: { kind: "action", actionId: "default-dictionary" },
  name: "Dictionary",
  icon: "tabler:book",
  targetCode: "zh-Hans",
  selection: "consolidates",
  answer: { Term: "consolidate", Definition: "巩固", Examples: ["a", "b"], Note: "", Tip: null },
  provider: "DeepSeek",
}

describe("cardRunText", () => {
  it("asks for the translation into the card's language, by its English name", () => {
    expect(cardRunText(translation)).toBe(
      "Translate the selected text into Simplified Mandarin Chinese.",
    )
  })

  it("names the action that was run, and says whose answer follows", () => {
    expect(cardRunText(dictionary)).toBe(
      'Run my "Dictionary" action on the selected text. The answer that follows is from the action\'s own AI: when I want it to be different, I want the action changed.',
    )
  })
})

describe("cardAnswerText", () => {
  it("is the translation itself", () => {
    expect(cardAnswerText(translation)).toBe("巩固")
  })

  it("puts each field the action filled on a line of its own, and leaves out the empty ones", () => {
    expect(cardAnswerText(dictionary)).toBe(
      'Term: consolidate\nDefinition: 巩固\nExamples: ["a","b"]',
    )
  })
})
