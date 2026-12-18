import type { Config } from "@/types/config/config"
import { describe, expect, it } from "vitest"
import { DEFAULT_TRANSLATE_PROMPT_ID } from "@/utils/constants/prompt"
import {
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

describe("renderSelectionContextPromptBlock", () => {
  it("renders nothing without a passage", () => {
    expect(renderSelectionContextPromptBlock(undefined)).toBeNull()
    expect(renderSelectionContextPromptBlock({ passage: "  " })).toBeNull()
  })

  it("renders the rules, then the passage after a blank line", () => {
    expect(renderSelectionContextPromptBlock({ passage: "The cat sat." })).toBe(
      `${SELECTION_CONTEXT_PROMPT_RULES}\n\nPassage:\nThe cat sat.`,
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
