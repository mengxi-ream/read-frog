// @vitest-environment jsdom

import type { SourceTextEdit } from "@/components/ui/selection-popover/source-text-edit"
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { TranslationContent } from "../translation-content"

vi.mock("@/components/thinking", () => ({ Thinking: () => null }))
vi.mock("@/components/ui/selection-popover/copy-button", () => ({ CopyButton: () => null }))
vi.mock("@/components/ui/selection-popover/source-text-edit", () => ({
  EditableSelectionSource: () => null,
}))
vi.mock("@/components/ui/selection-popover/speak-button", () => ({ SpeakButton: () => null }))

const sourceEdit: SourceTextEdit = {
  text: "source",
  next: null,
  editing: false,
  setEditing: () => {},
  typed: "",
  setTyped: () => {},
  commit: () => {},
}

describe("TranslationContent direction", () => {
  it.each(["fa", "ar", "ur", "he"] as const)(
    "renders a %s translation right to left",
    (targetLanguage) => {
      render(
        <TranslationContent
          sourceEdit={sourceEdit}
          translatedText="ترجمه"
          targetLanguage={targetLanguage}
          isTranslating={false}
          thinking={null}
        />,
      )

      expect(screen.getByText("ترجمه")).toHaveAttribute("dir", "rtl")
      expect(screen.getByText("ترجمه")).toHaveAttribute("lang", targetLanguage)
    },
  )

  it("keeps English translation left to right", () => {
    render(
      <TranslationContent
        sourceEdit={sourceEdit}
        translatedText="Translation"
        targetLanguage="en"
        isTranslating={false}
        thinking={null}
      />,
    )

    expect(screen.getByText("Translation")).toHaveAttribute("dir", "ltr")
    expect(screen.getByText("Translation")).toHaveAttribute("lang", "en")
  })
})
