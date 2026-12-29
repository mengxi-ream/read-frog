import type { LanguageTag } from "@read-frog/definitions"
import type { ReadAloudLanguage } from "../language"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  canWriteText,
  detectBasicLanguage,
  getContextLanguage,
  READ_ALOUD_DETECTION_MIN_LENGTH,
  resolveCardTextLanguage,
  resolveReadAloudLanguage,
} from "../language"

const { detectLanguageWithSourceMock } = vi.hoisted(() => ({
  detectLanguageWithSourceMock:
    vi.fn<(...args: any[]) => Promise<{ code: string; source: string }>>(),
}))

vi.mock("@/utils/content/language", () => ({
  detectLanguageWithSource: (...args: unknown[]) => detectLanguageWithSourceMock(...args),
}))

// Paragraphs long enough for basic detection to name their language.
const ENGLISH_PARAGRAPH =
  "Ask anyone in Amsterdam what makes a brown café special and you will hear the same word. It covers the warm light, the worn wooden tables and the regulars who have sat at the same bar for decades, talking over a beer."
const DUTCH_PARAGRAPH =
  "Ik fiets elke ochtend naar mijn werk in de stad. Onderweg kom ik langs de grachten, waar de bomen in de herfst prachtig verkleuren en de eerste toeristen al foto's maken van de oude huizen aan het water."
const CHINESE_PARAGRAPH =
  "这家咖啡馆的气氛非常温馨，让人感到放松和舒适。我们每个周末都会来这里喝咖啡，有时候一坐就是一个下午。店里的老板是一位很热情的老人，他总是记得每位常客喜欢喝什么，还会和大家聊聊最近发生的新鲜事。窗外是一条安静的小街，春天的时候两旁开满了樱花，秋天则铺满了金黄的落叶。很多附近的学生喜欢在这里看书写作业，因为这里不仅安静，而且咖啡的价格也很便宜。对我来说，这家小店已经不只是一个喝咖啡的地方，更像是城市里的第二个家。"
// Long enough only to choose between two languages.
const DUTCH_SENTENCE = "Ik fiets elke ochtend naar mijn werk in de stad."
const ENGLISH_SENTENCE = "I cycle to work in the city every single morning."
// English lines basic detection takes for Danish, Danish and Portuguese.
const SHORT_ENGLISH_LINES = [
  ["notes", "Release notes for version 2.3.1 here"],
  ["learning", "Machine learning model architecture"],
  ["newsletter", "Subscribe to our weekly newsletter"],
] as const

beforeEach(() => {
  detectLanguageWithSourceMock.mockReset()
})

describe("canWriteText", () => {
  it("matches the text's letters against the language's script", () => {
    expect(canWriteText("en", "Collection")).toBe(true)
    expect(canWriteText("zh-Hans", "gezellig")).toBe(false)
    expect(canWriteText("ru", "Привет")).toBe(true)
    expect(canWriteText("en", "Привет")).toBe(false)
    expect(canWriteText("ko", "한국어")).toBe(true)
  })

  it("lets each language that mixes scripts write all of them", () => {
    expect(canWriteText("ja", "食べる")).toBe(true)
    // Kana is Japanese only.
    expect(canWriteText("zh-Hans", "食べる")).toBe(false)
    expect(canWriteText("zh-Hant", "漢字")).toBe(true)
    expect(canWriteText("ja", "漢字")).toBe(true)
    expect(canWriteText("yue", "粵語")).toBe(true)
  })

  it("goes by the script most of a mixed text's words are in", () => {
    // Each Han, kana or Hangul character counts as a word.
    expect(canWriteText("zh-Hans", "我用iPhone拍照")).toBe(true)
    expect(canWriteText("en", "我用iPhone拍照")).toBe(false)
    expect(canWriteText("ja", "これはReact componentのrender methodです")).toBe(true)
    expect(canWriteText("en", "The word 你好 means hello")).toBe(true)
    expect(canWriteText("zh-Hans", "The word 你好 means hello")).toBe(false)
    expect(canWriteText("ru", "Я купил новый iPhone вчера")).toBe(true)
    expect(canWriteText("en", "The Russian word спасибо means thank you")).toBe(true)
    // A tie is the other script's.
    expect(canWriteText("zh-Hans", "你好 means hello")).toBe(true)
  })

  it("lets any language read a text with no letters", () => {
    expect(canWriteText("zh-Hans", "2024!")).toBe(true)
    expect(canWriteText("en", "")).toBe(true)
  })
})

describe("detectBasicLanguage", () => {
  it("names no language for text under 200 characters", () => {
    expect(READ_ALOUD_DETECTION_MIN_LENGTH).toBe(200)
    // franc alone answers French for this word (#4426).
    expect(detectBasicLanguage("Collection")).toBeNull()
    for (const [, line] of SHORT_ENGLISH_LINES) expect(detectBasicLanguage(line)).toBeNull()
    expect(detectBasicLanguage(DUTCH_SENTENCE)).toBeNull()
    expect(detectBasicLanguage(ENGLISH_PARAGRAPH)).toBe("en")
  })

  it("chooses among the given languages from 30 characters, keeping their own tags", () => {
    // franc's best guess is Galician; between the card's two it is Portuguese.
    const portuguese = "Eu vou de bicicleta para o trabalho todas as manhãs."
    expect(detectBasicLanguage(portuguese, ["pt-PT", "en"])).toBe("pt-PT")
    expect(detectBasicLanguage(DUTCH_SENTENCE, ["nl", "en"])).toBe("nl")
    expect(detectBasicLanguage(ENGLISH_SENTENCE, ["nl", "en"])).toBe("en")
    expect(detectBasicLanguage("Ik fiets naar mijn werk.", ["nl", "en"])).toBeNull()
  })
})

describe("getContextLanguage", () => {
  it("prefers the paragraph's language to the page's", () => {
    expect(
      getContextLanguage("Collection", { paragraph: ENGLISH_PARAGRAPH, pageLanguage: "fr" }),
    ).toBe("en")
  })

  it("takes the page's language for a paragraph too short to name its own", () => {
    expect(getContextLanguage("gezellig", { paragraph: "gezellig", pageLanguage: "nl" })).toBe("nl")
    // A heading or list item on an English page, not franc's guess at it.
    for (const [word, line] of SHORT_ENGLISH_LINES) {
      expect(getContextLanguage(word, { paragraph: line, pageLanguage: "en" })).toBe("en")
    }
    expect(getContextLanguage("fiets", { paragraph: DUTCH_SENTENCE, pageLanguage: "en" })).toBe(
      "en",
    )
  })

  it("reads an English line with a Chinese word in it in English, even on a Chinese page", () => {
    const paragraph =
      "The Chinese greeting 你好 is used every day by everyone, from children on their way to school to shopkeepers opening their doors in the morning, and visitors pick it up within their first hour in the country."
    const line = "The Chinese greeting 你好 is used every day by everyone"
    expect(getContextLanguage(line, { paragraph, pageLanguage: "zh-Hans" })).toBe("en")
    expect(getContextLanguage(line, { paragraph: line, pageLanguage: "zh-Hans" })).toBeNull()
    expect(getContextLanguage(line, { paragraph: line, pageLanguage: "en" })).toBe("en")
  })

  it("skips a language whose script cannot write the text", () => {
    // A Latin word on a Chinese page is not Chinese.
    expect(
      getContextLanguage("gezellig", { paragraph: CHINESE_PARAGRAPH, pageLanguage: "zh-Hans" }),
    ).toBeNull()
    expect(
      getContextLanguage("gezellig", { paragraph: CHINESE_PARAGRAPH, pageLanguage: "en" }),
    ).toBe("en")
  })

  it("takes the language the text is known to be in first", () => {
    expect(getContextLanguage("paciencia", { language: "es", paragraph: ENGLISH_PARAGRAPH })).toBe(
      "es",
    )
    expect(getContextLanguage("paciencia", { language: "ja", paragraph: ENGLISH_PARAGRAPH })).toBe(
      "en",
    )
  })
})

describe("resolveReadAloudLanguage", () => {
  it("reads in the picked language before anything else", async () => {
    await expect(
      resolveReadAloudLanguage("gezellig", {
        picked: "nl",
        origin: { pageLanguage: "en" },
        enableLLM: true,
      }),
    ).resolves.toEqual({ language: "nl", source: "picked" })
    expect(detectLanguageWithSourceMock).not.toHaveBeenCalled()
  })

  it("reads in the language of where the text came from, without detecting", async () => {
    await expect(
      resolveReadAloudLanguage("Collection", {
        origin: { paragraph: ENGLISH_PARAGRAPH },
        enableLLM: true,
      }),
    ).resolves.toEqual({ language: "en", source: "context" })
    expect(detectLanguageWithSourceMock).not.toHaveBeenCalled()
  })

  it("leaves short text to the fallback voice without LLM detection", async () => {
    await expect(
      resolveReadAloudLanguage("Collection", { origin: {}, enableLLM: false }),
    ).resolves.toEqual({ language: null, source: "fallback" })
  })

  it("detects text from 200 characters with basic detection", async () => {
    await expect(
      resolveReadAloudLanguage(DUTCH_PARAGRAPH, {
        origin: { pageLanguage: "zh-Hans" },
        enableLLM: false,
      }),
    ).resolves.toEqual({ language: "nl", source: "detected" })
    await expect(
      resolveReadAloudLanguage(DUTCH_SENTENCE, {
        origin: { pageLanguage: "zh-Hans" },
        enableLLM: false,
      }),
    ).resolves.toEqual({ language: null, source: "fallback" })
  })

  it("asks the LLM only once context found nothing, at any length", async () => {
    detectLanguageWithSourceMock.mockResolvedValue({ code: "nl", source: "llm" })

    await expect(
      resolveReadAloudLanguage("fiets", { origin: { pageLanguage: "zh-Hans" }, enableLLM: true }),
    ).resolves.toEqual({ language: "nl", source: "detected" })
    expect(detectLanguageWithSourceMock).toHaveBeenCalledExactlyOnceWith("fiets", {
      minLength: 0,
      enableLLM: true,
      llmFallbackToastContext: "speak",
    })
  })

  it("keeps basic detection's floor when the LLM fails and franc answers", async () => {
    detectLanguageWithSourceMock.mockResolvedValue({ code: "nl", source: "franc" })

    await expect(
      resolveReadAloudLanguage(DUTCH_SENTENCE, { origin: {}, enableLLM: true }),
    ).resolves.toEqual({ language: null, source: "fallback" })
  })
})

describe("resolveCardTextLanguage", () => {
  const english: ReadAloudLanguage = { language: "en", source: "context" }
  const dutch: ReadAloudLanguage = { language: "nl", source: "picked" }

  it("reads text only one of the card's languages can write in that language", () => {
    expect(resolveCardTextLanguage("gezellig", "gezellig", english, "zh-Hans")).toBe(english)
    expect(resolveCardTextLanguage("温馨舒适", "gezellig", english, "zh-Hans")).toEqual({
      language: "zh-Hans",
      source: "context",
    })
  })

  it("reads short text both can write in the selection's language", () => {
    expect(resolveCardTextLanguage("fiets", "fiets", dutch, "en")).toBe(dutch)
    expect(resolveCardTextLanguage("to cycle", "fiets", dutch, "en")).toBe(dutch)
  })

  it("lets the selection's language write the scripts of the selected text", () => {
    // CLDR writes Serbian in Cyrillic; picked for "hvala", it reads it.
    const serbian: ReadAloudLanguage = { language: "sr", source: "picked" }
    expect(resolveCardTextLanguage("hvala", "hvala", serbian, "en")).toBe(serbian)
    const uzbek: ReadAloudLanguage = { language: "uz", source: "picked" }
    expect(resolveCardTextLanguage("рахмат", "рахмат", uzbek, "ru")).toBe(uzbek)
    // English picked for Japanese: the kana the selection has none of is the answer's.
    const englishPicked: ReadAloudLanguage = { language: "en", source: "picked" }
    expect(resolveCardTextLanguage("東京", "東京", englishPicked, "ja")).toBe(englishPicked)
    expect(resolveCardTextLanguage("とうきょう", "東京", englishPicked, "ja")).toEqual({
      language: "ja",
      source: "context",
    })
  })

  it("detects between the two from 30 characters", () => {
    expect(resolveCardTextLanguage(ENGLISH_SENTENCE, "fiets", dutch, "en")).toEqual({
      language: "en",
      source: "detected",
    })
    expect(resolveCardTextLanguage(DUTCH_SENTENCE, "fiets", dutch, "en")).toEqual({
      language: "nl",
      source: "detected",
    })
  })

  describe("when the selection's language is unknown", () => {
    const fallback: ReadAloudLanguage = { language: null, source: "fallback" }

    it("reads text with letters in a script of the target's that the selected text has none in, in the target", () => {
      const context = (language: LanguageTag) => ({ language, source: "context" })
      // "bandwidth" selected in a Chinese paragraph, on a Chinese page.
      expect(
        resolveCardTextLanguage("带宽，指单位时间内的数据传输量", "bandwidth", fallback, "zh-Hans"),
      ).toEqual(context("zh-Hans"))
      expect(resolveCardTextLanguage("bandwidth", "bandwidth", fallback, "zh-Hans")).toBe(fallback)
      // Korean and Japanese write Han too: Hangul or kana tell the answer from a Han selection.
      expect(resolveCardTextLanguage("학습", "学习", fallback, "ko")).toEqual(context("ko"))
      expect(resolveCardTextLanguage("学习", "学习", fallback, "ko")).toBe(fallback)
      expect(resolveCardTextLanguage("とうきょう", "東京", fallback, "ja")).toEqual(context("ja"))
      expect(resolveCardTextLanguage("東京は日本の首都です", "東京", fallback, "ja")).toEqual(
        context("ja"),
      )
      expect(resolveCardTextLanguage("東京", "東京", fallback, "ja")).toBe(fallback)
    })

    it("gives text in the selected text's script to the target only when it is detected the likeliest", () => {
      // The selected word itself, on the card of a target that writes it too.
      expect(resolveCardTextLanguage("update", "update", fallback, "es")).toBe(fallback)
      expect(resolveCardTextLanguage(ENGLISH_SENTENCE, "update", fallback, "es")).toBe(fallback)
      expect(resolveCardTextLanguage("温馨舒适", "温馨", fallback, "zh-Hans")).toBe(fallback)
      expect(resolveCardTextLanguage(DUTCH_PARAGRAPH, "fiets", fallback, "nl")).toEqual({
        language: "nl",
        source: "detected",
      })
      expect(resolveCardTextLanguage(DUTCH_SENTENCE, "fiets", fallback, "nl")).toBe(fallback)
      expect(resolveCardTextLanguage(CHINESE_PARAGRAPH, "温馨", fallback, "zh-Hant")).toEqual({
        language: "zh-Hant",
        source: "detected",
      })
    })
  })
})
