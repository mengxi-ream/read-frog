import { describe, expect, it } from "vitest"
import { SUPPORTED_UI_LOCALES } from "@/utils/i18n/locales"
import { langCodeOfLocale } from "@/utils/layout-host/labels"
import { NOTEBASE_SCENES } from "../notebase-scene"
import { getPreviewReading, passageSentence } from "../preview-passage"

const NON_ENGLISH_LOCALES = SUPPORTED_UI_LOCALES.filter((locale) => locale !== "en")

describe("preview reading", () => {
  it("shows an English UI a French page, translated into English", () => {
    const { passage, translation } = getPreviewReading("en")
    expect(passage.lang).toBe("fr")
    expect(translation.lang).toBe("en")
    expect(translation.text).toBe(passageSentence(getPreviewReading("ja").passage))
  })

  for (const locale of NON_ENGLISH_LOCALES) {
    it(`shows a ${locale} UI an English page, translated into ${locale}`, () => {
      const { passage, translation } = getPreviewReading(locale)
      expect(passage.lang).toBe("en")
      expect(translation.lang).toBe(langCodeOfLocale(locale))
    })
  }

  it("keeps the selection and the word where the previews select them", () => {
    for (const { passage } of SUPPORTED_UI_LOCALES.map((locale) => getPreviewReading(locale))) {
      expect(passage.lines[1]).toContain(passage.selection)
      expect(passage.lines[2].startsWith(passage.word)).toBe(true)
    }
  })

  it("has each difficult word in the text once, apart from the word under the pointer", () => {
    for (const { passage } of SUPPORTED_UI_LOCALES.map((locale) => getPreviewReading(locale))) {
      const text = passage.lines.join("\n")
      for (const word of passage.difficultWords) {
        expect(text.split(word)).toHaveLength(2)
        expect(passage.word).not.toContain(word)
      }
    }
  })
})

describe("notebase scenes", () => {
  it("reviews one of the saved words", () => {
    for (const scene of Object.values(NOTEBASE_SCENES)) {
      expect(scene.notes.map((note) => note.term)).toContain(scene.card.term)
    }
  })

  it("saves French words for an English UI and English words for the others", () => {
    expect(NOTEBASE_SCENES.en.notes.map((note) => note.term)).not.toContain("habitat")
    for (const locale of NON_ENGLISH_LOCALES) {
      expect(NOTEBASE_SCENES[locale].card.term).toBe("habitat")
    }
  })
})
