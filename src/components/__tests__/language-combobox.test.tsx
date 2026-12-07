// @vitest-environment jsdom

import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { LanguageCombobox } from "../language-combobox"

describe("LanguageCombobox", () => {
  it("names the chosen language without its endonym, which only the list shows", () => {
    render(<LanguageCombobox value="ja" onValueChange={vi.fn<(value: string) => void>()} />)

    const trigger = screen.getByRole("combobox")
    expect(trigger).toHaveTextContent("Japanese")
    expect(trigger).not.toHaveTextContent("日本語")
  })

  it("names the auto row after the language it detected, with the auto badge", () => {
    render(
      <LanguageCombobox
        value="auto"
        detectedLangCode="fr"
        onValueChange={vi.fn<(value: string) => void>()}
      />,
    )

    const trigger = screen.getByRole("combobox")
    expect(trigger).toHaveTextContent("French")
    expect(trigger).not.toHaveTextContent("Français")
    expect(trigger).toHaveTextContent("auto")
  })
})
