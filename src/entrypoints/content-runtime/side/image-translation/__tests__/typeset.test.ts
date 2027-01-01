import type { ImageText } from "@/utils/image-translation/contract"
import { describe, expect, it } from "vitest"
import { typesetTexts } from "../typeset"

/** Every character as wide as it is high; Latin ones and spaces half of that. */
const measure = (text: string) =>
  Array.from(text).reduce((width, char) => width + (/[ -ɏ]/.test(char) ? 0.5 : 1), 0)

const passage = (part: Partial<ImageText> = {}): ImageText => ({
  id: 0,
  cx: 500,
  cy: 300,
  width: 200,
  height: 20,
  angle: 0,
  vertical: false,
  lineCount: 1,
  lineHeight: 20,
  align: "left",
  roomLeft: 0,
  roomRight: 0,
  color: "#000000",
  background: "#ffffff",
  outline: false,
  weight: 400,
  source: "Source",
  text: "译文",
  ...part,
})

function set(texts: ImageText[], { scale = 1, rtl = false, columns = true } = {}) {
  return [...typesetTexts(texts, { scale, rtl, columns, measure }).values()]
}

describe("which passages are written", () => {
  it("leaves out one that would have to be smaller than 10 px in the window", () => {
    const text = "一".repeat(18)
    // At 200 px wide, 18 characters go down to 11 px.
    expect(set([passage({ text })])[0]?.size).toBeCloseTo(11, 0)
    // Shown at half its size, that is 5.5 px.
    expect(set([passage({ text })], { scale: 0.5 })).toEqual([null])
    expect(set([passage({ text: "一".repeat(40) })])).toEqual([null])
  })

  it("uses the room beside a label before it makes it smaller", () => {
    const text = "一".repeat(18)
    const [layout] = set([passage({ text, roomRight: 200 })])
    expect(layout).toMatchObject({ size: 18, bounds: { left: -100, right: 224 } })
  })

  it("sets no word apart from itself, however narrow its box is", () => {
    const [layout] = set([
      passage({ text: "unbelievable words", width: 90, height: 60, lineCount: 3 }),
    ])
    expect(layout?.runs.map(({ text }) => text)).toEqual(["unbelievable", "words"])
  })

  it("sets labels of nearly one height in one size", () => {
    const heights = [20, 21, 19, 40]
    const layouts = set(heights.map((lineHeight, id) => passage({ id, lineHeight, height: 40 })))
    expect(layouts.map((layout) => layout?.size)).toEqual([18, 18, 18, 36])
  })
})

describe("where lines start", () => {
  it("starts at the right end of the box in a language that reads from there", () => {
    const text = "one two three four five six"
    const box = { text, height: 60, lineCount: 3, width: 120 }
    const [ltr] = set([passage(box)])
    const [rtl] = set([passage(box)], { rtl: true })
    expect(ltr).toMatchObject({ align: "left" })
    expect(new Set(ltr?.runs.map(({ x }) => x))).toEqual(new Set([-60]))
    expect(rtl).toMatchObject({ align: "right" })
    expect(new Set(rtl?.runs.map(({ x }) => x))).toEqual(new Set([60]))
  })
})

describe("what was set in columns", () => {
  const columns = { vertical: true, width: 50, height: 200, lineHeight: 25, lineCount: 2 }

  it("stays in columns from right to left, or turns on its side in a language without them", () => {
    const [upright] = set([passage({ ...columns, text: "一二三四五六七八九十甲乙" })])
    const xs = upright!.runs.map(({ x }) => x)
    expect(new Set(xs).size).toBe(2)
    expect(xs[0]).toBeGreaterThan(xs.at(-1)!)

    const [turned] = set([passage({ ...columns, text: "A short line" })], { columns: false })
    expect(turned?.angle).toBe(90)
  })
})
