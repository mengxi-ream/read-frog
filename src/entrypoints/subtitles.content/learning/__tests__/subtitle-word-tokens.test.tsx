// @vitest-environment jsdom
import { act, fireEvent, render } from "@testing-library/react"
import { Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { currentSubtitleAtom, subtitlesStore } from "../../atoms"
import { lookUpAtom, wordLookupAtom } from "../atoms"
import { SubtitleWordTokens } from "../subtitle-word-tokens"

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  const constants = await import("@/utils/constants/config")
  return { configAtom: atom(constants.DEFAULT_CONFIG) }
})

function renderLine(text = "You can see the blood run.") {
  subtitlesStore.set(currentSubtitleAtom, { text, start: 0, end: 5000 })
  const { container } = render(
    <Provider store={subtitlesStore}>
      <SubtitleWordTokens />
    </Provider>,
  )
  return [...container.querySelectorAll<HTMLElement>('[data-slot="subtitle-word"]')]
}

describe("SubtitleWordTokens", () => {
  afterEach(() => {
    window.getSelection()?.removeAllRanges()
    subtitlesStore.set(lookUpAtom, null)
    subtitlesStore.set(currentSubtitleAtom, null)
  })

  it("leaves a click that ends a text selection to the selection toolbar", () => {
    const words = renderLine()
    const range = document.createRange()
    range.setStart(words[4]!.firstChild!, 1)
    range.setEnd(words[4]!.firstChild!, 3)
    window.getSelection()!.addRange(range)

    fireEvent.click(words[4]!)

    expect(subtitlesStore.get(wordLookupAtom)).toBeNull()
  })

  it("clears a text selection on the line when the next cue comes on", () => {
    const words = renderLine()
    const range = document.createRange()
    range.setStart(words[1]!.firstChild!, 1)
    range.setEnd(words[3]!.firstChild!, 2)
    window.getSelection()!.addRange(range)

    act(() => {
      subtitlesStore.set(currentSubtitleAtom, {
        text: "We may go to the park now.",
        start: 2000,
        end: 5000,
      })
    })

    // Cleared, not just collapsed: clearing is what fires the selectionchange the toolbar closes on.
    expect(window.getSelection()!.rangeCount).toBe(0)
  })
})
