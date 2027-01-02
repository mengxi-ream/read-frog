import type { YoutubeTimedText } from "../fetchers/youtube/types"
import type { SubtitlesFragment } from "../types"
import { describe, expect, it } from "vitest"
import { MAX_CHARS_CJK } from "@/utils/constants/subtitles"
import { detectFormat } from "../fetchers/youtube/format-detector"
import { parseAnimatedSubtitles } from "../fetchers/youtube/parser/animated-parser"
import { parseKaraokeSubtitles } from "../fetchers/youtube/parser/karaoke-parser"
import { parseStandardSubtitles } from "../fetchers/youtube/parser/standard-parser"
import { parseStylizedKaraokeSubtitles } from "../fetchers/youtube/parser/stylized-karaoke-parser"
import { cutByRules } from "../processor/caption-cutter"
import { toCaptionWords } from "../processor/caption-words"
import { optimizeSubtitles } from "../processor/optimizer"

// Excerpts of real YouTube auto-captions (json3). Every seg after an event's
// first starts with a space; the first never does, though it starts a new word.
const KOREAN_ASR_EVENTS: YoutubeTimedText[] = [
  {
    tStartMs: 600,
    dDurationMs: 3599,
    wWinId: 1,
    segs: [
      { utf8: "아," },
      { utf8: " 여러분", tOffsetMs: 400 },
      { utf8: " 오늘", tOffsetMs: 1199 },
      { utf8: " 평택", tOffsetMs: 1400 },
      { utf8: " 가기로", tOffsetMs: 1699 },
      { utf8: " 해", tOffsetMs: 1999 },
    ],
  },
  { tStartMs: 2690, dDurationMs: 1509, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
  {
    tStartMs: 2700,
    dDurationMs: 4100,
    wWinId: 1,
    segs: [
      { utf8: "가지고" },
      { utf8: " 지금", tOffsetMs: 700 },
      { utf8: " 빨리", tOffsetMs: 800 },
      { utf8: " 화장을", tOffsetMs: 1099 },
      { utf8: " 해", tOffsetMs: 1399 },
    ],
  },
  { tStartMs: 4189, dDurationMs: 2611, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
  { tStartMs: 4199, dDurationMs: 2601, wWinId: 1, segs: [{ utf8: "주겠습니다." }] },
  { tStartMs: 7990, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
  {
    tStartMs: 8000,
    dDurationMs: 2899,
    wWinId: 1,
    segs: [
      { utf8: "아," },
      { utf8: " 힘들어.", tOffsetMs: 300 },
      { utf8: " 제가", tOffsetMs: 1000 },
      { utf8: " 아침부터", tOffsetMs: 1199 },
      { utf8: " 진짜", tOffsetMs: 1600 },
    ],
  },
  { tStartMs: 9990, dDurationMs: 909, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
  {
    tStartMs: 10000,
    dDurationMs: 3755,
    wWinId: 1,
    segs: [{ utf8: "일찍" }, { utf8: " 일어났거든요.", tOffsetMs: 199 }],
  },
]

const SPANISH_ASR_EVENTS: YoutubeTimedText[] = [
  {
    tStartMs: 11640,
    dDurationMs: 4960,
    wWinId: 1,
    segs: [
      { utf8: "¿Cómo" },
      { utf8: " estáis?", tOffsetMs: 200 },
      { utf8: " Digo", tOffsetMs: 1160 },
      { utf8: " las", tOffsetMs: 1400 },
      { utf8: " palabras", tOffsetMs: 1560 },
      { utf8: " para", tOffsetMs: 2240 },
    ],
  },
  { tStartMs: 14070, dDurationMs: 2530, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
  {
    tStartMs: 14080,
    dDurationMs: 4880,
    wWinId: 1,
    segs: [
      { utf8: "poderme" },
      { utf8: " expresar", tOffsetMs: 400 },
      { utf8: " al", tOffsetMs: 920 },
      { utf8: " mundo.", tOffsetMs: 1080 },
    ],
  },
  { tStartMs: 18950, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
]

// Cantonese auto-captions are coded "yue" and carry one character per seg.
const CANTONESE_ASR_EVENTS: YoutubeTimedText[] = [
  {
    tStartMs: 3800,
    dDurationMs: 8200,
    wWinId: 1,
    segs: [
      { utf8: "國" },
      { utf8: "加", tOffsetMs: 200 },
      { utf8: "州", tOffsetMs: 400 },
      { utf8: "有", tOffsetMs: 700 },
      { utf8: "個", tOffsetMs: 800 },
      { utf8: "快", tOffsetMs: 1100 },
      { utf8: "速", tOffsetMs: 1300 },
      { utf8: "約", tOffsetMs: 1600 },
      { utf8: "會", tOffsetMs: 1700 },
      { utf8: "研", tOffsetMs: 1900 },
      { utf8: "究，", tOffsetMs: 2100 },
      { utf8: "一", tOffsetMs: 2700 },
      { utf8: "男", tOffsetMs: 2800 },
      { utf8: "一", tOffsetMs: 3100 },
      { utf8: "女", tOffsetMs: 3200 },
      { utf8: "坐", tOffsetMs: 3400 },
      { utf8: "底，", tOffsetMs: 3600 },
    ],
  },
  { tStartMs: 7890, dDurationMs: 4110, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
  {
    tStartMs: 7900,
    dDurationMs: 7700,
    wWinId: 1,
    segs: [
      { utf8: "鐘" },
      { utf8: "聲", tOffsetMs: 200 },
      { utf8: "一", tOffsetMs: 500 },
      { utf8: "響", tOffsetMs: 600 },
      { utf8: "就", tOffsetMs: 900 },
      { utf8: "開", tOffsetMs: 1100 },
      { utf8: "始", tOffsetMs: 1300 },
      { utf8: "傾。", tOffsetMs: 1500 },
    ],
  },
  { tStartMs: 11990, dDurationMs: 3610, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
]

const rebalance = (fragments: SubtitlesFragment[], language: string) =>
  optimizeSubtitles(
    toCaptionWords(fragments).map(({ text, start, end }) => ({ text, start, end })),
    language,
  )

describe("youTube Subtitle Parsers", () => {
  describe("format Detection", () => {
    it("should detect karaoke format (multiple wpWinPosId at same timestamp)", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 2000, wpWinPosId: 1, segs: [{ utf8: "あ" }] },
        { tStartMs: 1000, dDurationMs: 2000, wpWinPosId: 2, segs: [{ utf8: "a" }] },
      ]
      expect(detectFormat(events)).toBe("karaoke")
    })

    it("should detect stylized karaoke format with repeated identical text on same track", () => {
      const events: YoutubeTimedText[] = [
        {
          tStartMs: 1000,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BDo you think even the wor/\u200Bst person" }],
        },
        {
          tStartMs: 1200,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BDo you think even the worst /\u200Bperson" }],
        },
        {
          tStartMs: 1400,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BDo you think even the worst per/\u200Bson" }],
        },
        {
          tStartMs: 1600,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BDo you think even the worst person/" }],
        },
      ]

      expect(detectFormat(events)).toBe("karaoke-stylized")
    })

    it("should default to standard format", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: "Hello" }] },
        { tStartMs: 3000, dDurationMs: 2000, segs: [{ utf8: "World" }] },
      ]
      expect(detectFormat(events)).toBe("standard")
    })

    it("should return standard for empty events", () => {
      expect(detectFormat([])).toBe("standard")
    })

    it("should detect animated format (many short-duration events with wpWinPosId)", () => {
      const events: YoutubeTimedText[] = Array.from({ length: 100 }, (_, i) => ({
        tStartMs: 1000 + i * 67,
        dDurationMs: 67,
        wpWinPosId: 3 + (i % 20),
        segs: [{ utf8: i % 5 === 0 ? "scrolling text" : "" }],
      }))
      expect(detectFormat(events)).toBe("animated")
    })

    it("should not detect animated for few events", () => {
      const events: YoutubeTimedText[] = Array.from({ length: 10 }, (_, i) => ({
        tStartMs: 1000 + i * 67,
        dDurationMs: 67,
        wpWinPosId: 3,
        segs: [{ utf8: "text" }],
      }))
      expect(detectFormat(events)).not.toBe("animated")
    })

    it("should not detect animated for normal-duration events", () => {
      const events: YoutubeTimedText[] = Array.from({ length: 100 }, (_, i) => ({
        tStartMs: i * 3000,
        dDurationMs: 2000,
        wpWinPosId: 3,
        segs: [{ utf8: "normal subtitle" }],
      }))
      expect(detectFormat(events)).not.toBe("animated")
    })
  })

  describe("karaoke Parser", () => {
    it("should select main track (prefer wpWinPosId: 3)", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 2000, wpWinPosId: 1, segs: [{ utf8: "ruby" }] },
        { tStartMs: 1000, dDurationMs: 2000, wpWinPosId: 3, segs: [{ utf8: "漢字" }] },
      ]
      const result = parseKaraokeSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("漢字")
    })

    it("should use largest wpWinPosId if 3 is not available", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 2000, wpWinPosId: 1, segs: [{ utf8: "small" }] },
        { tStartMs: 1000, dDurationMs: 2000, wpWinPosId: 5, segs: [{ utf8: "large" }] },
      ]
      const result = parseKaraokeSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("large")
    })

    it("should merge segs within event", () => {
      const events: YoutubeTimedText[] = [
        {
          tStartMs: 1000,
          dDurationMs: 3000,
          wpWinPosId: 3,
          segs: [{ utf8: "今日" }, { utf8: "は" }, { utf8: "晴れ" }],
        },
      ]
      const result = parseKaraokeSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("今日は晴れ")
      expect(result[0]!.start).toBe(1000)
      expect(result[0]!.end).toBe(4000)
    })

    it("should fix overlap between fragments", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 5000, wpWinPosId: 3, segs: [{ utf8: "First" }] },
        { tStartMs: 2000, dDurationMs: 3000, wpWinPosId: 3, segs: [{ utf8: "Second" }] },
      ]
      const result = parseKaraokeSubtitles(events)

      expect(result).toHaveLength(2)
      expect(result[0]!.end).toBe(2000) // Fixed from 6000 to 2000
      expect(result[1]!.start).toBe(2000)
    })

    it("should deduplicate adjacent identical text", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 1000, wpWinPosId: 3, segs: [{ utf8: "Same" }] },
        { tStartMs: 2000, dDurationMs: 1000, wpWinPosId: 3, segs: [{ utf8: "Same" }] },
        { tStartMs: 3000, dDurationMs: 1000, wpWinPosId: 3, segs: [{ utf8: "Different" }] },
      ]
      const result = parseKaraokeSubtitles(events)

      expect(result).toHaveLength(2)
      expect(result[0]!.text).toBe("Same")
      expect(result[0]!.start).toBe(1000)
      expect(result[0]!.end).toBe(3000) // Merged time range
      expect(result[1]!.text).toBe("Different")
    })

    it("should clean zero-width spaces", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 2000, wpWinPosId: 3, segs: [{ utf8: "Hello\u200BWorld" }] },
      ]
      const result = parseKaraokeSubtitles(events)

      expect(result[0]!.text).toBe("HelloWorld")
    })

    it("should skip empty segs", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 2000, wpWinPosId: 3, segs: [] },
        { tStartMs: 3000, dDurationMs: 2000, wpWinPosId: 3, segs: [{ utf8: "Valid" }] },
      ]
      const result = parseKaraokeSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("Valid")
    })

    it("should skip events with only whitespace", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 2000, wpWinPosId: 3, segs: [{ utf8: "   " }] },
        { tStartMs: 3000, dDurationMs: 2000, wpWinPosId: 3, segs: [{ utf8: "Valid" }] },
      ]
      const result = parseKaraokeSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("Valid")
    })
  })

  describe("stylized karaoke Parser", () => {
    it("should select the dense main track and ignore sparse overlay tracks", () => {
      const events: YoutubeTimedText[] = [
        {
          tStartMs: 1000,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BDo you think even the wor/\u200Bst person" }],
        },
        {
          tStartMs: 1200,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BDo you think even the worst /\u200Bperson" }],
        },
        {
          tStartMs: 1400,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BDo you think even the worst person/" }],
        },
        { tStartMs: 1500, dDurationMs: 200, wpWinPosId: 3, segs: [{ utf8: "Sparse overlay" }] },
      ]

      const result = parseStylizedKaraokeSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("Do you think even the worst person")
    })

    it("should merge slash-shifted variants into one clean sentence", () => {
      const events: YoutubeTimedText[] = [
        {
          tStartMs: 1000,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BCan /\u200Bchange...?" }],
        },
        {
          tStartMs: 1200,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BCan chan/\u200Bge...?" }],
        },
        {
          tStartMs: 1400,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BCan change...?/" }],
        },
      ]

      const result = parseStylizedKaraokeSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("Can change...?")
      expect(result[0]!.start).toBe(1000)
      expect(result[0]!.end).toBe(1600)
    })

    it("should merge progressive redraws across the same sentence family", () => {
      const events: YoutubeTimedText[] = [
        {
          tStartMs: 1000,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BThat /\u200Beverybody can be a good persons..." }],
        },
        {
          tStartMs: 1200,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BThat e/\u200Bverybody can be a good persons..." }],
        },
        {
          tStartMs: 1400,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BThat everybody can /\u200Bbe a good persons..." }],
        },
        {
          tStartMs: 1600,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BThat everybody can be /\u200Ba good persons..." }],
        },
      ]

      const result = parseStylizedKaraokeSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("That everybody can be a good persons...")
    })

    it("should split when the sentence really changes", () => {
      const events: YoutubeTimedText[] = [
        {
          tStartMs: 1000,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BDo you think even the worst /\u200Bperson" }],
        },
        {
          tStartMs: 1200,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BDo you think even the worst person/" }],
        },
        {
          tStartMs: 2300,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BCan /\u200Bchange...?" }],
        },
        {
          tStartMs: 2500,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "\u200BCan change...?/" }],
        },
      ]

      const result = parseStylizedKaraokeSubtitles(events)

      expect(result).toHaveLength(2)
      expect(result[0]!.text).toBe("Do you think even the worst person")
      expect(result[1]!.text).toBe("Can change...?")
    })

    it("should keep off-track dialogue that ends before the main track starts", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 1000, wpWinPosId: 2, segs: [{ utf8: "​嘿呀" }] },
        { tStartMs: 2000, dDurationMs: 1000, wpWinPosId: 2, segs: [{ utf8: "​你一直很忙,對吧?" }] },
        { tStartMs: 10000, dDurationMs: 200, wpWinPosId: 3, segs: [{ utf8: "​Can /​change...?" }] },
        { tStartMs: 10200, dDurationMs: 200, wpWinPosId: 3, segs: [{ utf8: "​Can change...?/" }] },
      ]

      const result = parseStylizedKaraokeSubtitles(events)

      expect(result).toHaveLength(3)
      expect(result[0]!.text).toBe("嘿呀")
      expect(result[1]!.text).toBe("你一直很忙,對吧?")
      expect(result[2]!.text).toBe("Can change...?")
      expect(result[0]!.start).toBeLessThan(result[1]!.start)
    })

    it("should still drop off-track events that overlap the main track", () => {
      const events: YoutubeTimedText[] = [
        {
          tStartMs: 1000,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "​Do you think even the wor/​st person" }],
        },
        {
          tStartMs: 1200,
          dDurationMs: 200,
          wpWinPosId: 2,
          segs: [{ utf8: "​Do you think even the worst person/" }],
        },
        { tStartMs: 1100, dDurationMs: 200, wpWinPosId: 3, segs: [{ utf8: "Sparse overlay" }] },
      ]

      const result = parseStylizedKaraokeSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("Do you think even the worst person")
    })

    it("should recover intro dialogue while still collapsing repeated song frames", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 217, dDurationMs: 1835, wpWinPosId: 2, pPenId: 2, segs: [{ utf8: "​嘿呀" }] },
        {
          tStartMs: 2052,
          dDurationMs: 1936,
          wpWinPosId: 2,
          pPenId: 2,
          segs: [{ utf8: "​你一直很忙,對吧?" }],
        },
        {
          tStartMs: 58008,
          dDurationMs: 2069,
          wpWinPosId: 3,
          segs: [{ utf8: "​你知道嗎，我總是在想" }],
        },
        {
          tStartMs: 58008,
          dDurationMs: 2069,
          wpWinPosId: 3,
          segs: [{ utf8: "​你知道嗎，我總是在想" }],
        },
        {
          tStartMs: 58008,
          dDurationMs: 2069,
          wpWinPosId: 3,
          segs: [{ utf8: "​你知道嗎，我總是在想" }],
        },
        { tStartMs: 60077, dDurationMs: 1935, wpWinPosId: 3, segs: [{ utf8: "​關於你我相戰" }] },
      ] as YoutubeTimedText[]

      const result = parseStylizedKaraokeSubtitles(events)

      const texts = result.map((fragment) => fragment.text)
      expect(texts).toContain("嘿呀")
      expect(texts).toContain("你一直很忙,對吧?")
      expect(texts.filter((text) => text === "你知道嗎，我總是在想")).toHaveLength(1)

      for (let i = 1; i < result.length; i++) {
        expect(result[i]!.start).toBeGreaterThanOrEqual(result[i - 1]!.start)
        expect(result[i - 1]!.end).toBeLessThanOrEqual(result[i]!.start)
      }
    })
  })

  describe("auto-captions, cut into lines", () => {
    const linesOf = (events: YoutubeTimedText[], language: string) =>
      cutByRules(parseStandardSubtitles(events), language)

    it("gives each word the time it is said at, also where one event runs into the next", () => {
      const words = parseStandardSubtitles(SPANISH_ASR_EVENTS).filter(({ text }) => text)

      expect(words.slice(4, 8)).toEqual([
        { text: "palabras", start: 13200, end: 13880 },
        { text: "para", start: 13880, end: 14070 },
        { text: "poderme", start: 14080, end: 14480 },
        { text: "expresar", start: 14480, end: 15000 },
      ])
    })

    it("puts spaces between the words of Korean and Spanish", () => {
      expect(linesOf(KOREAN_ASR_EVENTS, "ko")).toEqual([
        {
          text: "아, 여러분 오늘 평택 가기로 해",
          start: 600,
          end: 2690,
          isContinued: true,
        },
        { text: "가지고 지금 빨리 화장을 해 주겠습니다.", start: 2700, end: 6800 },
        { text: "아, 힘들어. 제가 아침부터 진짜 일찍 일어났거든요.", start: 8000, end: 13755 },
      ])
      expect(linesOf(SPANISH_ASR_EVENTS, "es").map((line) => line.text)).toEqual([
        "¿Cómo estáis? Digo las palabras para poderme expresar al mundo.",
      ])
    })

    it("puts none between the words of Cantonese", () => {
      expect(linesOf(CANTONESE_ASR_EVENTS, "yue").map((line) => line.text)).toEqual([
        "國加州有個快速約會研究，",
        "一男一女坐底，鐘聲一響就開始傾。",
      ])
    })
  })

  describe("animated Parser", () => {
    it("should deduplicate consecutive identical text frames", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 4688, dDurationMs: 67, wpWinPosId: 3, segs: [{ utf8: "閃避子彈！" }] },
        { tStartMs: 4755, dDurationMs: 67, wpWinPosId: 4, segs: [{ utf8: "閃避子彈！" }] },
        { tStartMs: 4822, dDurationMs: 67, wpWinPosId: 5, segs: [{ utf8: "閃避子彈！" }] },
      ]
      const result = parseAnimatedSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("閃避子彈！")
      expect(result[0]!.start).toBe(4688)
      expect(result[0]!.end).toBe(4889)
    })

    it("should split when text changes between frames", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 24008, dDurationMs: 67, wpWinPosId: 3, segs: [{ utf8: "現在向你道別吧！" }] },
        { tStartMs: 24075, dDurationMs: 67, wpWinPosId: 4, segs: [{ utf8: "現在向你道別吧！" }] },
        {
          tStartMs: 24200,
          dDurationMs: 67,
          wpWinPosId: 5,
          segs: [{ utf8: "沒人會聽到你的哀求！" }],
        },
        {
          tStartMs: 24300,
          dDurationMs: 67,
          wpWinPosId: 6,
          segs: [{ utf8: "沒人會聽到你的哀求！" }],
        },
      ]
      const result = parseAnimatedSubtitles(events)

      expect(result).toHaveLength(2)
      expect(result[0]!.text).toBe("現在向你道別吧！")
      expect(result[0]!.end).toBeLessThanOrEqual(24200)
      expect(result[1]!.text).toBe("沒人會聽到你的哀求！")
    })

    it("should skip events with empty text", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 67, wpWinPosId: 3, segs: [{ utf8: "" }] },
        { tStartMs: 1067, dDurationMs: 67, wpWinPosId: 4, segs: [{ utf8: "" }] },
        { tStartMs: 1134, dDurationMs: 67, wpWinPosId: 5, segs: [{ utf8: "Visible text." }] },
      ]
      const result = parseAnimatedSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("Visible text.")
    })

    it("should handle single event", () => {
      const events: YoutubeTimedText[] = [
        {
          tStartMs: 1,
          dDurationMs: 3853,
          wpWinPosId: 2,
          segs: [{ utf8: "Warning: content may be disturbing." }],
        },
      ]
      const result = parseAnimatedSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("Warning: content may be disturbing.")
      expect(result[0]!.start).toBe(1)
      expect(result[0]!.end).toBe(3854)
    })

    it("should clean zero-width spaces from text", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 67, wpWinPosId: 3, segs: [{ utf8: "Hello​ world​" }] },
      ]
      const result = parseAnimatedSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("Hello world")
    })

    it("should fix overlap between fragments", () => {
      const events: YoutubeTimedText[] = [
        { tStartMs: 1000, dDurationMs: 5000, wpWinPosId: 3, segs: [{ utf8: "First" }] },
        { tStartMs: 4000, dDurationMs: 67, wpWinPosId: 4, segs: [{ utf8: "Second" }] },
      ]
      const result = parseAnimatedSubtitles(events)

      expect(result).toHaveLength(2)
      expect(result[0]!.end).toBe(4000)
      expect(result[1]!.start).toBe(4000)
    })

    it("should merge segments from multiple segs in one event", () => {
      const events: YoutubeTimedText[] = [
        {
          tStartMs: 1000,
          dDurationMs: 67,
          wpWinPosId: 3,
          segs: [{ utf8: "" }, { utf8: "" }, { utf8: "你所有的進步" }, { utf8: "" }],
        },
        {
          tStartMs: 1067,
          dDurationMs: 67,
          wpWinPosId: 4,
          segs: [{ utf8: "" }, { utf8: "" }, { utf8: "你所有的進步" }, { utf8: "" }],
        },
      ]
      const result = parseAnimatedSubtitles(events)

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("你所有的進步")
    })
  })

  describe("standard Format + Optimizer", () => {
    it("should merge consecutive fragments", () => {
      const fragments = [
        { text: "Hello", start: 0, end: 500 },
        { text: "world.", start: 500, end: 1000 },
      ]
      const result = rebalance(fragments, "en")

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("Hello world.")
    })

    it("should split on sentence boundaries when lines are long enough", () => {
      const fragments = [
        {
          text: "This is the first complete sentence that really ends right here.",
          start: 0,
          end: 1000,
        },
        {
          text: "And this is the second complete sentence that also ends right here.",
          start: 1000,
          end: 2000,
        },
      ]
      const result = rebalance(fragments, "en")

      expect(result).toHaveLength(2)
      expect(result[0]!.text).toBe(
        "This is the first complete sentence that really ends right here.",
      )
      expect(result[1]!.text).toBe(
        "And this is the second complete sentence that also ends right here.",
      )
    })

    it("should merge short English lines into target range", () => {
      const fragments = [
        { text: "I agree.", start: 0, end: 500 },
        { text: "It is true.", start: 500, end: 1000 },
        { text: "We can do this.", start: 1000, end: 1500 },
        { text: "Let's ship now.", start: 1500, end: 2000 },
      ]

      const result = rebalance(fragments, "en")

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("I agree. It is true. We can do this. Let's ship now.")
    })

    it("should merge short non-English lines into target range", () => {
      const fragments = [
        { text: "我们走吧。", start: 0, end: 500 },
        { text: "现在开始。", start: 500, end: 1000 },
        { text: "马上出发。", start: 1000, end: 1500 },
      ]

      const result = rebalance(fragments, "zh")

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("我们走吧。现在开始。马上出发。")
    })

    it("should stop merging when exceeding English upper bound", () => {
      const fragments = [
        { text: "one two three four five six seven eight nine ten.", start: 0, end: 500 },
        {
          text: "eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty.",
          start: 500,
          end: 1000,
        },
        { text: "extra words.", start: 1000, end: 1500 },
      ]

      const result = rebalance(fragments, "en")

      expect(result).toHaveLength(2)
      expect(result[0]!.text.split(/\s+/).length).toBe(20)
      expect(result[1]!.text).toBe("extra words.")
    })

    it("should use non-CJK range for French text", () => {
      const fragments = [
        { text: "one two three four five six seven.", start: 0, end: 500 },
        { text: "eight nine ten eleven twelve thirteen.", start: 500, end: 1000 },
        {
          text: "fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three.",
          start: 1000,
          end: 1500,
        },
      ]

      const result = rebalance(fragments, "fr")

      expect(result).toHaveLength(2)
      expect(result[0]!.text.split(/\s+/).length).toBe(13)
      expect(result[1]!.text.split(/\s+/).length).toBe(10)
    })

    it("should treat Thai as CJK group and merge short lines", () => {
      const fragments = [
        { text: "สวัสดี", start: 0, end: 500 },
        { text: "ครับ", start: 500, end: 1000 },
      ]

      const result = rebalance(fragments, "th")

      // Both fragments are short (< 15 CJK min), should merge
      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("สวัสดีครับ")
    })

    it("should split on timeout (gap > 1000ms)", () => {
      const fragments = [
        { text: "First part", start: 0, end: 1000 },
        { text: "Second part", start: 2500, end: 3500 },
      ]
      const result = rebalance(fragments, "en")

      expect(result).toHaveLength(2)
    })

    it("should join Cantonese word-level fragments without spaces", () => {
      const result = rebalance(parseStandardSubtitles(CANTONESE_ASR_EVENTS), "yue")

      expect(result.map((f) => f.text)).toEqual([
        "國加州有個快速約會研究，一男一女坐底，鐘聲一響就開始傾。",
      ])
    })

    it("should keep spaces between Korean words when joining word-level fragments", () => {
      // With AI segmentation on, YouTube ASR arrives one word per fragment.
      const result = rebalance(parseStandardSubtitles(KOREAN_ASR_EVENTS), "ko")

      expect(result.map((f) => f.text)).toEqual([
        "아,",
        "여러분 오늘 평택 가기로 해 가지고 지금 빨리 화장을",
        "해 주겠습니다.",
        "아, 힘들어.",
        "제가 아침부터 진짜 일찍 일어났거든요.",
      ])
      // The spaces it adds count toward the character limit, as they do in the ASR parser.
      expect(Math.max(...result.map((f) => f.text.length))).toBeLessThanOrEqual(MAX_CHARS_CJK)
    })

    it("should handle CJK languages (no space separator)", () => {
      const fragments = [
        { text: "今日は", start: 0, end: 500 },
        { text: "晴れです。", start: 500, end: 1000 },
      ]
      const result = rebalance(fragments, "ja")

      expect(result).toHaveLength(1)
      expect(result[0]!.text).toBe("今日は晴れです。")
    })

    it("should split Chinese on timeout", () => {
      const fragments = [
        { text: "你好", start: 0, end: 500 },
        { text: "很高兴认识你", start: 2000, end: 3000 }, // gap > 1000ms
      ]
      const result = rebalance(fragments, "zh")

      expect(result).toHaveLength(2)
      expect(result[0]!.text).toBe("你好")
      expect(result[1]!.text).toBe("很高兴认识你")
    })

    it.each(["ja", "", "en"])(
      "counts Japanese by its characters in a track marked %j",
      (language) => {
        const words = Array.from({ length: 60 }, (_, i) => ({
          text: "ことば",
          start: i * 300,
          end: i * 300 + 300,
        }))

        const lengths = rebalance(words, language).map((line) => line.text.length)

        expect(Math.max(...lengths)).toBeLessThanOrEqual(30)
        expect(Math.min(...lengths)).toBeGreaterThanOrEqual(15)
      },
    )

    it("should return empty array for empty input", () => {
      const result = rebalance([], "en")
      expect(result).toEqual([])
    })
  })
})
