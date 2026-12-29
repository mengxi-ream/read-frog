import { describe, expect, it } from "vitest"
import {
  getPreviousSentences,
  keepShownUntilLonger,
  renderCaptionPromptBlock,
} from "../translation-context"

it("takes the last three sentences, oldest first", () => {
  const sentences = ["1", "2", "3", "4"].map((text) => ({ text }))
  expect(getPreviousSentences(sentences)).toEqual(["2", "3", "4"])
  expect(getPreviousSentences(sentences.slice(0, 1))).toEqual(["1"])
})

it("keeps what is shown until the new translation is longer", () => {
  expect(keepShownUntilLonger("今天我们", "今")).toBe("今天我们")
  expect(keepShownUntilLonger("今天我们", "今天我们讨论")).toBe("今天我们讨论")
  expect(keepShownUntilLonger("", "今")).toBe("今")
})

describe("renderCaptionPromptBlock", () => {
  it("leaves out what there is none of", () => {
    const block = renderCaptionPromptBlock({ previousSentences: [] })
    expect(block).toContain("Live Caption Rules")
    expect(block).not.toContain("Earlier Sentences")
    expect(block).not.toContain("Translation On Screen")
  })

  it("holds the earlier sentences and the translation on screen", () => {
    const block = renderCaptionPromptBlock({
      previousSentences: ["Sato spoke first.", "He left."],
      shown: { source: "Then she", translation: "然后她" },
    })
    expect(block).toContain("Sato spoke first.\nHe left.")
    expect(block).toContain("Source: Then she\nTranslation: 然后她")
  })
})
