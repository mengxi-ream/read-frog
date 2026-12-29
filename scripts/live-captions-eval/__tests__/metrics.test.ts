import type { Recording, RunEvent } from "../recording.ts"
import { describe, expect, it } from "vitest"
import {
  align,
  chrF,
  countTerms,
  getPercentiles,
  getRewriting,
  score,
  toUnits,
} from "../metrics.ts"
import { parseRun, parseSrt } from "../recording.ts"
import { createBlindSheet } from "../sheet.ts"

function shown(line: number, ...texts: string[]): RunEvent[] {
  return texts.map((text, index) => ({
    type: "translation",
    atMs: index,
    line,
    source: "",
    text,
    complete: true,
    final: index === texts.length - 1,
  }))
}

describe("toUnits", () => {
  it("compares words in English and characters in Japanese and Chinese", () => {
    expect(toUnits("It's 1,000 miles, OK?", "en")).toEqual(["its", "1000", "miles", "ok"])
    expect(toUnits("３.5％ です。", "ja-JP")).toEqual(["3", ".", "5", "で", "す"])
    expect(toUnits("你好，世界！", "zh")).toEqual(["你", "好", "世", "界"])
  })
})

describe("align", () => {
  it("counts edits and says where each reference unit is", () => {
    expect(align(Array.from("abcd"), Array.from("abxcd"))).toEqual({
      edits: 1,
      positions: [1, 2, 4, 5],
    })
    expect(align(Array.from("abcd"), Array.from("abd"))).toEqual({
      edits: 1,
      positions: [1, 2, undefined, 3],
    })
    expect(align(Array.from("ab"), [])).toEqual({ edits: 2, positions: [undefined, undefined] })
  })
})

describe("chrF", () => {
  it("goes from 0 for nothing in common to 100 for the same text", () => {
    expect(chrF("今天天气很好", "今天天气很好")).toBeCloseTo(100)
    expect(chrF("今天天气很好", "abc")).toBe(0)
    expect(chrF("今天天气很好", "今天天气不错")).toBeGreaterThan(chrF("今天天气很好", "天不错啊"))
  })
})

describe("getRewriting", () => {
  it("is free to add to a line and costs all that follows a change", () => {
    expect(getRewriting(shown(1, "今天", "今天很好"))).toBe(0)
    expect(getRewriting(shown(1, "今天很好", "今天不错啊呀"))).toBe(2 / 6)
  })

  it("does not take a new line for a change to the one before", () => {
    expect(getRewriting([...shown(1, "甲乙"), ...shown(2, "丙丁")])).toBe(0)
  })
})

describe("countTerms", () => {
  it("counts only lines whose source has the term", () => {
    const events: RunEvent[] = [
      {
        type: "translation",
        atMs: 0,
        line: 1,
        source: "熊本県で",
        text: "在熊本县",
        complete: true,
        final: true,
      },
      {
        type: "translation",
        atMs: 1,
        line: 2,
        source: "熊本の",
        text: "在隈本",
        complete: true,
        final: true,
      },
      {
        type: "translation",
        atMs: 2,
        line: 3,
        source: "東京",
        text: "东京",
        complete: true,
        final: true,
      },
    ]
    expect(countTerms(events, [{ source: "熊本", accepted: ["熊本"] }])).toEqual({
      found: 2,
      right: 1,
    })
  })
})

it("takes percentiles from the values themselves", () => {
  expect(getPercentiles([5, 1, 4, 2, 3])).toEqual({ p50: 3, p95: 5, count: 5 })
  expect(getPercentiles([])).toBeUndefined()
})

const recording: Recording = {
  id: "zh-test",
  sourceLanguage: "zh",
  targetLanguage: "en",
  reference: [
    { startMs: 1000, endMs: 3000, text: "你好世界。" },
    { startMs: 4000, endMs: 6000, text: "今天很好。" },
  ],
  terms: [],
}

const events: RunEvent[] = [
  { type: "transcript", atMs: 2500, utterance: "1", text: "你好", final: false },
  {
    type: "translation",
    atMs: 3000,
    line: 1,
    source: "你好",
    text: "Hello",
    complete: true,
    final: false,
  },
  { type: "transcript", atMs: 3500, utterance: "1", text: "你好世界。", final: true },
  {
    type: "translation",
    atMs: 4000,
    line: 1,
    source: "你好世界。",
    text: "Hello world.",
    complete: true,
    final: true,
  },
  { type: "transcript", atMs: 7000, utterance: "2", text: "今天很号。", final: true },
  {
    type: "translation",
    atMs: 8000,
    line: 2,
    source: "今天很号。",
    text: "Today is good.",
    complete: true,
    final: true,
  },
]

describe("score", () => {
  it("measures delays from when the words were said", () => {
    const scores = score(recording, events)
    expect(scores.errorRate).toBe(1 / 8)
    expect(scores.firstTranslationMs).toBe(2000)
    // 你 1500, 好 2000 → 2500; 世 2500, 界 3000 → 3500; 今天很好 4500 to 6000 → 7000.
    expect(scores.recognitionMs).toEqual({ p50: 1000, p95: 2500, count: 8 })
    // 你好 at 3000, 世界 at 4000, 今天很好 at 8000.
    expect(scores.wordMs).toEqual({ p50: 1500, p95: 3500, count: 8 })
    expect(scores.lineFirstMs).toEqual({ p50: 2000, p95: 4000, count: 2 })
    expect(scores.lineFinalMs).toEqual({ p50: 1000, p95: 2000, count: 2 })
  })

  it("leaves words that were missed out of the delays", () => {
    const scores = score(recording, events.slice(0, 4))
    expect(scores.errorRate).toBe(4 / 8)
    expect(scores.recognitionMs).toEqual({ p50: 500, p95: 1000, count: 4 })
    expect(scores.lineFinalMs).toEqual({ p50: 1000, p95: 1000, count: 1 })
  })

  it("counts a word only once all its text is translated, and as endless if it never is", () => {
    const partial: RunEvent[] = [
      { ...events[1]!, complete: false } as RunEvent,
      { ...events[3]!, atMs: 3800, complete: false, final: false } as RunEvent,
    ]
    const wordMs = (more: RunEvent[]) => score(recording, [events[2]!, ...partial, ...more]).wordMs
    expect(wordMs([events[3]!])).toEqual({ p50: 1500, p95: 2500, count: 4 })
    expect(wordMs([])).toEqual({ p50: Infinity, p95: Infinity, count: 4 })
  })

  it("does not care which line was translated first", () => {
    const [first, second] = [events[3]!, events[5]!]
    const swapped = [
      ...events.slice(0, 1),
      events[2]!,
      events[4]!,
      second,
      { ...first, atMs: 9000 },
    ]
    // 世界 was said by 3000 and 今天很好 by 6000.
    expect(score(recording, swapped).lineFinalMs).toEqual({ p50: 2000, p95: 6000, count: 2 })
  })

  it("counts everything as missed when nothing was recognized", () => {
    expect(score(recording, [])).toMatchObject({
      errorRate: 1,
      firstTranslationMs: undefined,
      recognitionMs: undefined,
    })
  })
})

describe("reading files", () => {
  it("reads subtitles with Windows line ends and a byte order mark", () => {
    const srt =
      "\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n你好\r\n世界\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\n再见\r\n"
    expect(parseSrt(srt)).toEqual([
      { startMs: 1000, endMs: 2500, text: "你好 世界" },
      { startMs: 3_600_000, endMs: 3_601_000, text: "再见" },
    ])
  })

  it("puts a run in order of time and names the line that is wrong", () => {
    const lines = events.map((event) => JSON.stringify(event))
    expect(parseRun(lines.toReversed().join("\n"))).toEqual(events)
    expect(() => parseRun(`${lines[0]}\n{"type":"other"}`)).toThrow("Line 2")
  })
})

describe("createBlindSheet", () => {
  it("puts each translation beside its source and names nobody", () => {
    const runs = ["azure", "soniox"].map((name) => ({ recording, name, events }))
    const { sheet, key } = createBlindSheet(runs)
    const rows = sheet.trim().split("\r\n")
    expect(rows).toHaveLength(3)
    expect(rows[1]).toBe('"zh-test#1","你好世界。","Hello world.","","Hello world.",""')
    expect(rows[2]).toContain("Today is good.")
    expect(sheet).not.toMatch(/azure|soniox/)
    expect(key["zh-test#1"]!.toSorted()).toEqual(["azure", "soniox"])
  })
  it("keeps a translation beside its source when lines are missed or finish out of order", () => {
    const getCells = (some: RunEvent[]) =>
      createBlindSheet([{ recording, name: "azure", events: some }])
        .sheet.trim()
        .split("\r\n")
        .slice(1)
        .map((row) => row.split(",")[2])
    expect(getCells(events.slice(0, 4))).toEqual(['"Hello world."', '""'])
    expect(getCells([events[5]!, events[3]!])).toEqual(['"Hello world."', '"Today is good."'])
  })
})
