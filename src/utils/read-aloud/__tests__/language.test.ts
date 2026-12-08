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

const ENGLISH_PARAGRAPH =
  "Ask anyone in Amsterdam what makes a brown café special and you will hear the same word."
const DUTCH_SENTENCE = "Ik fiets elke ochtend naar mijn werk in de stad."
const ENGLISH_SENTENCE = "I cycle to work in the city every single morning."
const CHINESE_PARAGRAPH =
  "这家咖啡馆的气氛非常温馨，让人感到放松和舒适。我们每个周末都会来这里喝咖啡。"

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

  it("counts Latin letters only in a text written in nothing else", () => {
    expect(canWriteText("zh-Hans", "我用iPhone拍照")).toBe(true)
    expect(canWriteText("en", "我用iPhone拍照")).toBe(false)
    expect(canWriteText("ja", "これはiPhoneです")).toBe(true)
  })

  it("lets any language read a text with no letters", () => {
    expect(canWriteText("zh-Hans", "2024!")).toBe(true)
    expect(canWriteText("en", "")).toBe(true)
  })
})

describe("detectBasicLanguage", () => {
  it("detects nothing under 30 characters", () => {
    expect("Collection".length).toBeLessThan(READ_ALOUD_DETECTION_MIN_LENGTH)
    // franc alone answers French for this word (#4426).
    expect(detectBasicLanguage("Collection")).toBeNull()
    expect(detectBasicLanguage(ENGLISH_PARAGRAPH)).toBe("en")
  })

  it("chooses among the given languages, keeping their own tags", () => {
    const portuguese = "Eu vou de bicicleta para o trabalho todas as manhãs."
    // franc's best guess is Galician; between the card's two it is Portuguese.
    expect(detectBasicLanguage(portuguese)).not.toBe("pt-PT")
    expect(detectBasicLanguage(portuguese, ["pt-PT", "en"])).toBe("pt-PT")
    expect(detectBasicLanguage(DUTCH_SENTENCE, ["nl", "en"])).toBe("nl")
    expect(detectBasicLanguage(ENGLISH_SENTENCE, ["nl", "en"])).toBe("en")
  })
})

describe("getContextLanguage", () => {
  it("prefers the paragraph's language to the page's", () => {
    expect(
      getContextLanguage("Collection", { paragraph: ENGLISH_PARAGRAPH, pageLanguage: "fr" }),
    ).toBe("en")
  })

  it("falls back to the page's language when the paragraph is too short to tell", () => {
    expect(getContextLanguage("gezellig", { paragraph: "gezellig", pageLanguage: "nl" })).toBe("nl")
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

  it("detects text from 30 characters with basic detection", async () => {
    await expect(
      resolveReadAloudLanguage(DUTCH_SENTENCE, {
        origin: { pageLanguage: "zh-Hans" },
        enableLLM: false,
      }),
    ).resolves.toEqual({ language: "nl", source: "detected" })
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

  it("keeps the 30-character floor when the LLM fails and basic detection answers", async () => {
    detectLanguageWithSourceMock.mockResolvedValue({ code: "fr", source: "franc" })

    await expect(
      resolveReadAloudLanguage("Collection", { origin: {}, enableLLM: true }),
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
      expect(resolveCardTextLanguage(DUTCH_SENTENCE, "fiets", fallback, "nl")).toEqual({
        language: "nl",
        source: "detected",
      })
      expect(resolveCardTextLanguage(CHINESE_PARAGRAPH, "温馨", fallback, "zh-Hant")).toEqual({
        language: "zh-Hant",
        source: "detected",
      })
    })
  })
})
