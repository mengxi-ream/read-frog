// @vitest-environment jsdom
import type { VocabLevel } from "@read-frog/api-contract"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CORNER_SWAP_MS } from "../corner"
import { LevelPicker } from "../level-picker"

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/difficult-words/levels", () => ({
  NOT_LEARNING: "not-learning",
  getVocabLanguageName: () => "German",
  getLevelLabel: (level: string) => level,
  getLevelDescription: (level: string) => `${level} description`,
}))

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("LevelPicker", () => {
  it("takes no press in its first moments, the second of a double-click on the card that was in its place", async () => {
    const onPick = vi.fn<(level: VocabLevel) => Promise<void>>(() => Promise.resolve())
    const onDismiss = vi.fn<() => void>()
    render(
      <LevelPicker
        lang="de"
        onPick={onPick}
        onPickNotLearning={() => Promise.resolve()}
        onDismiss={onDismiss}
      />,
    )
    const a1 = screen.getByRole("button", { name: /^A1/ })
    const later = screen.getByRole("button", { name: "difficultWords.level.later" })

    await act(() => vi.advanceTimersByTimeAsync(CORNER_SWAP_MS - 100))
    fireEvent.click(a1)
    fireEvent.click(later)
    expect(onPick).not.toHaveBeenCalled()
    expect(onDismiss).not.toHaveBeenCalled()
    expect(a1).not.toHaveProperty("disabled", true)

    await act(() => vi.advanceTimersByTimeAsync(100))
    fireEvent.click(later)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    fireEvent.click(a1)
    expect(onPick).toHaveBeenCalledWith("A1")
  })

  it("saves that the reader is not learning the language once, and takes another choice after a failure", async () => {
    let fail = () => {}
    const onPick = vi.fn<(level: VocabLevel) => Promise<void>>(() => Promise.resolve())
    const onPickNotLearning = vi.fn<() => Promise<void>>(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error("offline"))
        }),
    )
    render(
      <LevelPicker
        lang="de"
        onPick={onPick}
        onPickNotLearning={onPickNotLearning}
        onDismiss={vi.fn<() => void>()}
      />,
    )
    await act(() => vi.advanceTimersByTimeAsync(CORNER_SWAP_MS))
    const notLearning = screen.getByRole("button", { name: /^difficultWords\.level\.notLearning/ })
    const a1 = screen.getByRole("button", { name: /^A1/ })

    fireEvent.click(notLearning)
    fireEvent.click(notLearning)
    fireEvent.click(a1)
    expect(onPickNotLearning).toHaveBeenCalledTimes(1)
    expect(onPick).not.toHaveBeenCalled()

    await act(async () => fail())
    fireEvent.click(a1)
    expect(onPick).toHaveBeenCalledWith("A1")
  })
})
