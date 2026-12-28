import type { Config } from "@/types/config/config"
import { describe, expect, it } from "vitest"
import { DEFAULT_TRANSLATE_PROMPT_ID } from "@/utils/constants/prompt"
import {
  isWordOrShortPhrase,
  renderSelectionContextPromptBlock,
  SELECTION_CONTEXT_CHAR_LIMIT,
  SELECTION_CONTEXT_PROMPT_RULES,
  toSelectionPromptContext,
} from "../selection-context"
import { getTranslatePromptFromConfig } from "../translate"

const translateConfig: Pick<Config["pageTranslation"], "customPromptsConfig"> = {
  customPromptsConfig: { promptId: DEFAULT_TRANSLATE_PROMPT_ID, patterns: [] },
}

describe("toSelectionPromptContext", () => {
  it("joins the paragraphs around the selection", () => {
    expect(toSelectionPromptContext([" First. ", "", "Second."], "First")).toEqual({
      passage: "First.\n\nSecond.",
    })
  })

  it("gives nothing when there is no text to give", () => {
    expect(toSelectionPromptContext(undefined, "cat")).toBeUndefined()
    expect(toSelectionPromptContext([], "cat")).toBeUndefined()
    expect(toSelectionPromptContext(["", "  "], "cat")).toBeUndefined()
  })

  it("gives nothing when the passage would only repeat the input", () => {
    // The whole paragraph selected, give or take its punctuation and line breaks.
    expect(toSelectionPromptContext(["The cat sat."], "The cat\nsat")).toBeUndefined()
    // A selection longer than the cut: the passage no longer holds it.
    const long = "word ".repeat(SELECTION_CONTEXT_CHAR_LIMIT / 4)
    expect(toSelectionPromptContext([long], long)).toBeUndefined()
  })

  it("cuts the passage to the custom actions' limit", () => {
    const context = toSelectionPromptContext(["x".repeat(SELECTION_CONTEXT_CHAR_LIMIT + 50)], "x")

    expect(context?.passage).toHaveLength(SELECTION_CONTEXT_CHAR_LIMIT)
  })

  it("drops an emoji the cut would split in half", () => {
    const before = "x".repeat(SELECTION_CONTEXT_CHAR_LIMIT - 1)
    const context = toSelectionPromptContext([`${before}😀 and more`], "x")

    expect(context?.passage).toBe(before)
  })
})

describe("isWordOrShortPhrase", () => {
  it.each(["suit", "get on well with", "on ambition’s behalf", "U.S.", "一石二鸟"])(
    "takes %s for one",
    (text) => expect(isWordOrShortPhrase(text)).toBe(true),
  )

  it.each([
    "a suit that was dropped by the court",
    "well, maybe",
    "It ended. Nobody knew",
    "他们说好了，明天去",
    "这一代人和上一代人的想法差别很大",
  ])("does not take %s for one", (text) => expect(isWordOrShortPhrase(text)).toBe(false))
})

describe("renderSelectionContextPromptBlock", () => {
  it("renders nothing without a passage", () => {
    expect(renderSelectionContextPromptBlock(undefined, "Chinese")).toBeNull()
    expect(renderSelectionContextPromptBlock({ passage: "  " }, "Chinese")).toBeNull()
  })

  it("renders the rules, then the passage after a blank line", () => {
    expect(renderSelectionContextPromptBlock({ passage: "The cat sat." }, "Chinese")).toBe(
      `${SELECTION_CONTEXT_PROMPT_RULES}\n\nPassage:\nThe cat sat.`,
    )
  })

  it("asks for a word with its sentence as a dictionary would give it, in the target language", () => {
    const passage = "He sued. The suit was dropped. A new suit followed."
    const context = toSelectionPromptContext([passage], "suit", {
      before: "A new ",
      after: " followed.",
    })
    const block = renderSelectionContextPromptBlock(context, "Japanese")!

    expect(block).not.toContain(SELECTION_CONTEXT_PROMPT_RULES)
    expect(block).toContain("into natural Japanese")
    expect(block.endsWith(`\n\nPassage:\n${passage}\n\nSentence:\nA new [[suit]] followed.`)).toBe(
      true,
    )
  })

  it("asks for a longer selection as it does without the sentence", () => {
    const paragraphs = ["The team has done much. It is far from done, and the money is gone."]
    const input = "It is far from done, and the money is gone"

    expect(toSelectionPromptContext(paragraphs, input, { before: "", after: "." })).toEqual(
      toSelectionPromptContext(paragraphs, input),
    )
  })

  it("puts the passage last in the system prompt, out of the user message", () => {
    const { systemPrompt, prompt } = getTranslatePromptFromConfig(
      translateConfig,
      "Chinese",
      "cat",
      {
        selectionContext: { passage: "The cat sat." },
      },
    )

    expect(
      systemPrompt.endsWith(`\n\n${SELECTION_CONTEXT_PROMPT_RULES}\n\nPassage:\nThe cat sat.`),
    ).toBe(true)
    expect(prompt).toBe("Translate to Chinese:\n\n\ncat")
  })

  it("does not let a passage rewrite the prompt's tokens", () => {
    const { systemPrompt } = getTranslatePromptFromConfig(translateConfig, "Chinese", "cat", {
      selectionContext: { passage: "A {{input}} sat on the {{targetLanguage}} mat." },
    })

    expect(systemPrompt).toContain("Passage:\nA {{input}} sat on the {{targetLanguage}} mat.")
  })

  it("leaves a prompt built without a passage unchanged", () => {
    const without = getTranslatePromptFromConfig(translateConfig, "Chinese", "cat")
    const withEmpty = getTranslatePromptFromConfig(translateConfig, "Chinese", "cat", {
      selectionContext: undefined,
    })

    expect(withEmpty).toEqual(without)
  })
})
