// @vitest-environment jsdom
import type { SpotCheckView } from "../session"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SETTLE_VISIBLE_MS } from "@/hooks/use-user-settled"
import {
  SELECTION_CONTENT_OVERLAY_LAYERS,
  UNASKED_CARD_Z_INDEX,
} from "@/utils/constants/selection-overlay-layers"
import { IN_PAGE_PANEL_WIDTH_VAR } from "@/utils/in-page-panel"
import { SpotCheck, SpotCheckStart } from "../spot-check"

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))

const QUESTION: SpotCheckView = {
  word: {
    lang: "en",
    word: "tentative",
    lemma: "tentative",
    p: 0.25,
    before: "The crews reached a ",
    after: " agreement.",
  },
  number: 2,
  total: 3,
}

function renderQuestion(check = QUESTION) {
  const onAnswer = vi.fn<(known: boolean) => void>()
  const onDismiss = vi.fn<() => void>()
  render(<SpotCheck check={check} onAnswer={onAnswer} onDismiss={onDismiss} />)
  return { onAnswer, onDismiss }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("SpotCheck", () => {
  it("shows the word, its sentence in the word's language, and which of the page's questions it is", () => {
    renderQuestion()

    const card = screen.getByRole("dialog", { name: "difficultWords.spotCheck.title" })
    const sentence = screen.getByText(
      (_, element) => element?.textContent === "The crews reached a tentative agreement.",
    )
    expect(card.contains(sentence)).toBe(true)
    expect(sentence.closest("[lang]")?.getAttribute("lang")).toBe("en")
    expect(screen.getAllByText("tentative")).toHaveLength(2)
    expect(screen.getByLabelText("difficultWords.spotCheck.progress").textContent).toBe("2/3")
  })

  it("leaves the count out of a page's only question", () => {
    renderQuestion({ ...QUESTION, number: 1, total: 1 })

    expect(screen.queryByLabelText("difficultWords.spotCheck.progress")).toBeNull()
  })

  it("answers with either button, and closes with ✕ or Escape", () => {
    const { onAnswer, onDismiss } = renderQuestion()

    fireEvent.click(screen.getByRole("button", { name: "difficultWords.spotCheck.known" }))
    fireEvent.click(screen.getByRole("button", { name: "difficultWords.spotCheck.unknown" }))
    expect(onAnswer.mock.calls).toEqual([[true], [false]])
    expect(onDismiss).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "difficultWords.spotCheck.dismiss" }))
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    expect(onDismiss).toHaveBeenCalledTimes(2)
  })

  it("takes no focus on a mouse press, so a key meant for the page answers nothing, and still answers the click", () => {
    const { onAnswer, onDismiss } = renderQuestion()

    for (const name of [
      "difficultWords.spotCheck.known",
      "difficultWords.spotCheck.unknown",
      "difficultWords.spotCheck.dismiss",
    ]) {
      // A press the card cancels keeps the focus where it was: on the page.
      expect(fireEvent.mouseDown(screen.getByRole("button", { name }))).toBe(false)
    }

    fireEvent.click(screen.getByRole("button", { name: "difficultWords.spotCheck.known" }))
    fireEvent.click(screen.getByRole("button", { name: "difficultWords.spotCheck.dismiss" }))
    expect(onAnswer).toHaveBeenCalledWith(true)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it("draws under a word card the reader opened, as a card that came up on its own", () => {
    renderQuestion()

    const card = screen.getByRole("dialog")
    const popover = Number(SELECTION_CONTENT_OVERLAY_LAYERS.popover.replace(/^z-/, ""))
    expect(card.style.zIndex).toBe(String(UNASKED_CARD_Z_INDEX))
    expect(UNASKED_CARD_Z_INDEX).toBeLessThan(popover)
    expect(card.className).not.toContain(SELECTION_CONTENT_OVERLAY_LAYERS.selectionOverlay)
  })

  it("closes with Escape pressed on the page, which keeps the focus, unless something there used it", () => {
    const { onDismiss } = renderQuestion()

    // A menu of the page closing on it, as base-ui's do.
    const useEscape = (event: KeyboardEvent) => event.preventDefault()
    document.addEventListener("keydown", useEscape)
    fireEvent.keyDown(document.body, { key: "Escape" })
    document.removeEventListener("keydown", useEscape)
    // An input method taking it to cancel what is being composed.
    fireEvent.keyDown(document.body, { key: "Escape", isComposing: true })
    fireEvent.keyDown(document.body, { key: "Enter" })
    expect(onDismiss).not.toHaveBeenCalled()

    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})

describe("SpotCheckStart", () => {
  it("calls back once the reader has settled on the page, and not with the pointer where the card shows", async () => {
    vi.useFakeTimers()
    const onSettled = vi.fn<() => void>()
    render(<SpotCheckStart onSettled={onSettled} />)

    // On screen long enough, but nothing says anyone is reading.
    await act(() => vi.advanceTimersByTimeAsync(SETTLE_VISIBLE_MS))
    expect(onSettled).not.toHaveBeenCalled()

    // Scrolled, with the pointer in the corner the card takes.
    fireEvent.scroll(window)
    fireEvent.pointerMove(window, { clientX: window.innerWidth - 40, clientY: 40 })
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(onSettled).not.toHaveBeenCalled()

    fireEvent.pointerMove(window, { clientX: 40, clientY: 400 })
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(onSettled).toHaveBeenCalledTimes(1)
  })

  it("keeps the card from coming under the pointer where it shows left of the side panel in the page", async () => {
    vi.useFakeTimers()
    const html = document.documentElement
    // jsdom lays nothing out. The panel starts at 600, and the card ends 16 px before it.
    const clientWidth = vi.spyOn(html, "clientWidth", "get").mockReturnValue(1000)
    html.style.setProperty(IN_PAGE_PANEL_WIDTH_VAR, "400px")
    try {
      const onSettled = vi.fn<() => void>()
      render(<SpotCheckStart onSettled={onSettled} />)
      await act(() => vi.advanceTimersByTimeAsync(SETTLE_VISIBLE_MS))

      fireEvent.scroll(window)
      fireEvent.pointerMove(window, { clientX: 500, clientY: 40 })
      await act(() => vi.advanceTimersByTimeAsync(1_000))
      expect(onSettled).not.toHaveBeenCalled()

      fireEvent.pointerMove(window, { clientX: 40, clientY: 400 })
      await act(() => vi.advanceTimersByTimeAsync(1_000))
      expect(onSettled).toHaveBeenCalledTimes(1)
    } finally {
      html.style.removeProperty(IN_PAGE_PANEL_WIDTH_VAR)
      clientWidth.mockRestore()
    }
  })
})
