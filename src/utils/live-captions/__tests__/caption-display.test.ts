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

  it("shows the only line for both rows", () => {
    const view = selectLiveCaptionDisplay([line("f0", "hello there", "你好")])
    expect(view.original).toEqual({ key: "f0", text: "hello there" })
    expect(view.translation).toEqual({ key: "f0", text: "你好" })
  })

  it("keeps the previous sentence's translation while the newest has none yet", () => {
    const view = selectLiveCaptionDisplay([
      line("c0", "first sentence.", "第一句。"),
      line("f1", "second one forming", ""),
    ])
    // Original follows the newest sentence immediately...
    expect(view.original).toEqual({ key: "f1", text: "second one forming" })
    // ...but the translation row holds the previous sentence until the new one is translated.
    expect(view.translation).toEqual({ key: "c0", text: "第一句。" })
  })

  it("moves the translation row to the newest sentence once it has a translation", () => {
    const view = selectLiveCaptionDisplay([
      line("c0", "first sentence.", "第一句。"),
      line("f1", "second one forming", "第二句"),
    ])
    expect(view.translation).toEqual({ key: "f1", text: "第二句" })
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
