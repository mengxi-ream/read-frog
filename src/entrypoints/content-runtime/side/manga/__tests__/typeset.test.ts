import type { MangaBlock } from "@/utils/manga/contract"
import { describe, expect, it } from "vitest"
import {
  columnCells,
  fitHorizontal,
  fitVertical,
  lineTokens,
  typesetBlock,
  wrapHorizontal,
  writesInColumns,
} from "../typeset"

/** A font where a CJK character is a square and anything else half of one. */
function measure(text: string, size: number) {
  let width = 0
  for (const char of text) width += /[　-鿿＀-￯]/u.test(char) ? size : size / 2
  return width
}

const NO_LINE_START = "，。！？、：；…）」』》”,.!?:;)"

function block(overrides: Partial<MangaBlock>): MangaBlock {
  return {
    id: 0,
    box: [100, 100, 200, 160],
    angle: 0,
    vertical: false,
    lineCount: 2,
    bubble: null,
    textColor: "black",
    outline: false,
    text: "Hello",
    ...overrides,
  }
}

describe("line breaking", () => {
  it("breaks Chinese between any two characters, keeping punctuation with the one before", () => {
    expect(lineTokens("你好，世界。")).toEqual(["你", "好，", "世", "界。"])
  })

  it("breaks English between words", () => {
    expect(lineTokens("Wait, what?! No way.")).toEqual(["Wait, ", "what?! ", "No ", "way."])
  })

  it("never starts a line with punctuation that ends one", () => {
    const text = "我们快走吧，他们来了！不要回头。快点，再快点！"
    for (const width of [2, 3, 4, 5, 6, 7]) {
      const lines = wrapHorizontal(text, 10, width * 10, measure)
      expect(lines.join("")).toBe(text)
      expect(lines.filter((line) => NO_LINE_START.includes(line[0]!))).toEqual([])
    }
  })

  it("keeps English words whole", () => {
    const lines = wrapHorizontal("The quick brown fox jumps over the lazy dog", 10, 60, measure)
    expect(lines).toEqual(["The quick", "brown fox", "jumps over", "the lazy dog"])
  })

  it("splits a word only when it can't fit a line on its own", () => {
    for (const text of ["Aaaaaaaaaaaaaaaargh!", "No! Aaaaaaaaaaaaaaaargh!"]) {
      const lines = wrapHorizontal(text, 10, 50, measure)
      expect(lines.join("").replaceAll(" ", "")).toBe(text.replaceAll(" ", ""))
      expect(lines.filter((line) => measure(line, 10) > 50)).toEqual([])
    }
  })

  it("makes the text smaller until it fits the area", () => {
    const { size, lines } = fitHorizontal("我们快走吧，他们来了！", 60, 60, 40, measure)
    expect(lines.length * size * 1.25).toBeLessThanOrEqual(60)
    for (const line of lines) expect(measure(line, size)).toBeLessThanOrEqual(60 * 1.04)
    expect(size).toBeLessThan(40)
  })
})

describe("columns", () => {
  it("turns punctuation, and keeps a number of one or two digits in one cell", () => {
    expect(columnCells("第12话，3人（啊！）")).toEqual([
      "第",
      "12",
      "话",
      "︐",
      "3",
      "人",
      "︵",
      "啊",
      "︕",
      "︶",
    ])
    expect(columnCells("2026年")).toEqual(["2", "0", "2", "6", "年"])
  })

  it.each([
    "我们快走吧，他们来了！不要回头。快点，再快点！",
    "你在说什么呢～快点过来啊～",
    "他说：快走；别回头~好",
  ])("never starts a column with punctuation that ends one: %s", (text) => {
    for (const height of [30, 40, 50, 60, 70]) {
      const { columns } = fitVertical(text, 200, height, 10)
      expect(columns.flat()).toEqual(columnCells(text))
      for (const column of columns) {
        expect("︐︑︒︓︔︕︖︙︶﹂﹄︾︴").not.toContain(column[0])
      }
    }
  })

  it("sets Chinese and Japanese in columns, other languages in lines", () => {
    expect(["zh-Hans", "zh-Hant", "ja", "yue"].map(writesInColumns)).toEqual([
      true,
      true,
      true,
      true,
    ])
    expect(["en", "ko", "pt-BR", "jv"].map(writesInColumns)).toEqual([false, false, false, false])
  })
})

describe("typesetBlock", () => {
  const columns = { sharesBubble: false, columns: true, measure }
  const lines = { sharesBubble: false, columns: false, measure }

  it("sets vertical lettering in columns, for a language that writes them", () => {
    const vertical = block({ box: [100, 100, 160, 300], vertical: true, text: "我们走吧。" })
    expect(typesetBlock(vertical, columns)?.mode).toBe("vertical")
    expect(typesetBlock({ ...vertical, text: "Let's go." }, lines)?.mode).toBe("horizontal")
  })

  it("turns the text as the original was turned", () => {
    const layout = typesetBlock(block({ angle: -12, text: "Bang!" }), lines)
    expect(layout).toMatchObject({ mode: "horizontal", angle: -12 })
  })

  it("lets text alone in its bubble take most of it, and keeps text that shares one in its box", () => {
    const bubble: [number, number, number, number] = [60, 60, 300, 260]
    const alone = typesetBlock(block({ bubble, text: "Where did everyone go?" }), lines)!
    const shared = typesetBlock(block({ bubble, text: "Where did everyone go?" }), {
      ...lines,
      sharesBubble: true,
    })!
    expect(alone.width).toBeGreaterThan(110)
    expect(alone.width).toBeLessThanOrEqual(240 * 0.82)
    expect(shared.width).toBeLessThanOrEqual(110 * 1.04)
    // Within the bubble, with a margin.
    expect(alone.centerX - alone.width / 2).toBeGreaterThanOrEqual(60)
    expect(alone.centerX + alone.width / 2).toBeLessThanOrEqual(300)
  })

  it("outlines text that sat over the picture", () => {
    expect(typesetBlock(block({ outline: true }), lines)?.strokeWidth).toBeGreaterThanOrEqual(2)
    expect(typesetBlock(block({ outline: false }), lines)?.strokeWidth).toBe(0)
  })

  it("sets nothing for a block without a translation", () => {
    expect(typesetBlock(block({ text: null }), lines)).toBeNull()
    expect(typesetBlock(block({ text: "  " }), lines)).toBeNull()
  })
})
