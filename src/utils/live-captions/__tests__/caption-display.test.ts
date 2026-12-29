import { describe, expect, it } from "vitest"
import {
  commonPrefixLength,
  diffRow,
  selectLiveCaptionDisplay,
  splitGraphemes,
  splitWords,
} from "../caption-display"

const line = (key: string, text: string, translation: string) => ({ key, text, translation })

describe("selectLiveCaptionDisplay", () => {
  it("is empty when there are no lines", () => {
    expect(selectLiveCaptionDisplay([])).toEqual({ original: null, translation: null })
  })

  it("shows the only line for both rows under one cross-phase key", () => {
    const view = selectLiveCaptionDisplay([line("f0", "hello there", "你好")])
    // A forming line `f0` and its committed form `c0` share the row identity `s0`.
    expect(view.original).toEqual({ key: "s0", text: "hello there" })
    expect(view.translation).toEqual({ key: "s0", text: "你好" })
  })

  it("keeps the previous sentence's translation while the newest has none yet", () => {
    const view = selectLiveCaptionDisplay([
      line("c0", "first sentence.", "第一句。"),
      line("f1", "second one forming", ""),
    ])
    expect(view.original).toEqual({ key: "s1", text: "second one forming" })
    expect(view.translation).toEqual({ key: "s0", text: "第一句。" })
  })

  it("moves the translation row to the newest sentence once it has a translation", () => {
    const view = selectLiveCaptionDisplay([
      line("c0", "first sentence.", "第一句。"),
      line("f1", "second one forming", "第二句"),
    ])
    expect(view.translation).toEqual({ key: "s1", text: "第二句" })
  })

  it("holds the shown translation, never regressing to an earlier sentence", () => {
    const first = selectLiveCaptionDisplay([line("c0", "a.", "甲"), line("f1", "b forming", "乙")])
    expect(first.translation).toEqual({ key: "s1", text: "乙" })
    // The forming tail is re-worded and its tentative translation drops: do not fall back to s0.
    const next = selectLiveCaptionDisplay(
      [line("c0", "a.", "甲"), line("f1", "b reworded", "")],
      first,
    )
    expect(next.translation).toEqual({ key: "s1", text: "乙" })
  })

  it("does not blank the translation row once it has shown something", () => {
    const first = selectLiveCaptionDisplay([line("f0", "a forming", "你好")])
    // The sentence commits and its final translation has not come back yet (empty).
    const next = selectLiveCaptionDisplay([line("c0", "a.", "")], first)
    expect(next.translation).toEqual({ key: "s0", text: "你好" })
  })

  it("resets the held translation on the listening placeholder", () => {
    const prev = selectLiveCaptionDisplay([line("f0", "a", "你好")])
    const view = selectLiveCaptionDisplay([line("listening", "Listening…", "")], prev)
    expect(view.original).toEqual({ key: "listening", text: "Listening…" })
    expect(view.translation).toBeNull()
  })
})

describe("splitWords / splitGraphemes", () => {
  it("splits source on whitespace and treats empty as no units", () => {
    expect(splitWords("  a  b\tc ")).toEqual(["a", "b", "c"])
    expect(splitWords("   ")).toEqual([])
  })

  it("splits translation by grapheme regardless of script", () => {
    expect(splitGraphemes("你好A")).toEqual(["你", "好", "A"])
    expect(splitGraphemes("")).toEqual([])
  })
})

describe("commonPrefixLength", () => {
  it("counts shared leading characters", () => {
    expect(commonPrefixLength("abcd", "abxy")).toBe(2)
    expect(commonPrefixLength("abc", "abc")).toBe(3)
    expect(commonPrefixLength("", "x")).toBe(0)
  })
})

describe("diffRow", () => {
  const words = splitWords
  const graphemes = splitGraphemes

  it("is a block when the sentence key changes or there is no previous", () => {
    expect(diffRow(null, { key: "f0", text: "a b" }, words)).toEqual({
      kind: "block",
      units: ["a", "b"],
    })
    expect(diffRow({ key: "c0", text: "old" }, { key: "f1", text: "new line" }, words)).toEqual({
      kind: "block",
      units: ["new", "line"],
    })
  })

  it("is idle when nothing changed", () => {
    expect(diffRow({ key: "f0", text: "a b" }, { key: "f0", text: "a b" }, words)).toEqual({
      kind: "idle",
    })
  })

  it("appends only the new trailing words of the same sentence", () => {
    expect(diffRow({ key: "f0", text: "a b" }, { key: "f0", text: "a b c d" }, words)).toEqual({
      kind: "append",
      units: ["c", "d"],
    })
  })

  it("rewrites by keeping the shared prefix and fading the rest", () => {
    // "你好世" -> "你好朋友": shares "你好" (2 chars), tail "朋友" fades.
    expect(
      diffRow({ key: "f0", text: "你好世" }, { key: "f0", text: "你好朋友" }, graphemes),
    ).toEqual({ kind: "rewrite", keepChars: 2, tail: "朋友" })
  })

  it("treats a shortened tail as a rewrite, not an append", () => {
    const patch = diffRow({ key: "f0", text: "a b c" }, { key: "f0", text: "a b" }, words)
    expect(patch.kind).toBe("rewrite")
  })
})
