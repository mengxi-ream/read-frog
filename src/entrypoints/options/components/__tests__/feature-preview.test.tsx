// @vitest-environment jsdom

import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { PreviewStage } from "../feature-preview"

describe("preview stage", () => {
  // Pointer-events and select-none alone don't reach into a shadow root, whose reset turns them
  // back on: the PDF preview draws the real Dictionary card in one.
  it("is inert, so nothing drawn in it can be clicked, focused or selected", () => {
    render(
      <PreviewStage data-testid="stage">
        <button type="button">Speak</button>
      </PreviewStage>,
    )
    expect(screen.getByTestId("stage").hasAttribute("inert")).toBe(true)
  })
})
