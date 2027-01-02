import type { PictureText } from "@/utils/image-translation/protocol"
import { describe, expect, it } from "vitest"
import { typesetTexts } from "../typeset"

/** Every character as wide as it is high; Latin ones and spaces half of that. */
const measure = (text: string) =>
  Array.from(text).reduce((width, char) => width + (/[ -ɏ]/.test(char) ? 0.5 : 1), 0)

const passage = (part: Partial<PictureText> = {}): PictureText => ({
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

function set(texts: PictureText[], { rtl = false, columns = true } = {}) {
  return [...typesetTexts(texts, { rtl, columns, measure }).values()]
}

describe("how large a passage is written", () => {
  it("is as small as it takes for all of one far too long for its box to be in that", () => {
    const text = "一".repeat(400)
    const [layout] = set([passage({ text })])
    expect(layout!.runs.map((run) => run.text).join("")).toBe(text)
    const { left, right, top, bottom } = layout!.bounds
    expect(right - left).toBeLessThanOrEqual(200)
    expect(bottom - top).toBeLessThan(22)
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

describe("where bars are in the box of a passage", () => {
  const box = { width: 200, height: 48, lineCount: 2, lineHeight: 20 }
  const inFirstLine = { top: -24, bottom: 0 }
  /** Where each run begins and ends, from the left of the box. */
  const ends = ({ runs, size, align }: ReturnType<typeof set>[number]) =>
    runs.map(({ text, x }) => {
      const width = measure(text) * size
      const left = align === "left" ? x : align === "right" ? x - width : x - width / 2
      return [left + 100, left + width + 100]
    })

  it("begins a line after one, though that made its lines pass for lined up at the right", () => {
    const bars = [{ left: -100, right: 20, ...inFirstLine }]
    const text = "一二三四五六七八九十"
    const [layout] = set([passage({ ...box, text, bars, align: "right" })])
    expect(layout).toMatchObject({ size: 18, align: "left" })
    expect(layout!.runs.map((run) => run.text)).toEqual(["一二三四", "五六七八九十"])
    expect(ends(layout!)).toEqual([
      [124.5, 196.5],
      [0, 108],
    ])
  })

  it("ends a line at one, and goes on past one", () => {
    const bars = [
      { left: -40, right: 0, ...inFirstLine },
      { left: 60, right: 100, ...inFirstLine },
    ]
    const [layout] = set([passage({ ...box, text: "一二三四五六七八九十", bars })])
    expect(layout!.runs.map((run) => run.text)).toEqual(["一二三", "四五", "六七八九十"])
    for (const [left, right] of ends(layout!).slice(0, 2)) {
      expect(bars.every((bar) => right! <= bar.left + 100 || left! >= bar.right + 100)).toBe(true)
    }
  })

  it("goes around them from the right in a language that reads from there", () => {
    const bars = [{ left: -20, right: 20, ...inFirstLine }]
    const text = "one two three four five six seven"
    const [layout] = set([passage({ ...box, text, bars })], { rtl: true })
    expect(layout!.align).toBe("right")
    const [first, second] = ends(layout!)
    expect(first![1]).toBe(200)
    expect(first![0]).toBeGreaterThanOrEqual(120)
    expect(second![1]).toBeLessThanOrEqual(80)
    expect(layout!.runs.map((run) => run.text).join(" ")).toBe(text)
  })

  it.each([
    ["the letters don't reach one", { left: 60, right: 100, ...inFirstLine }],
    ["they leave it no room", { left: -100, right: 100, top: -24, bottom: 24 }],
  ])("is set as without them where %s", (_name, bar) => {
    const part = { ...box, text: "一二三四五" }
    expect(set([passage({ ...part, bars: [bar] })])).toEqual(set([passage(part)]))
  })
})
