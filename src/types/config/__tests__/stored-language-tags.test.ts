import { describe, expect, it } from "vitest"
import { testSeries } from "@/utils/config/__tests__/example/v121"
import { migrate } from "@/utils/config/migration-scripts/v121-to-v122"
import { migrate as migrateV132ToV133 } from "@/utils/config/migration-scripts/v132-to-v133"
import { migrate as migrateV159ToV160 } from "@/utils/config/migration-scripts/v159-to-v160"
import { configSchema } from "../config"

// The v121 fixtures use gemini-2.5-pro, deepseek-v4-flash and gpt-4o-mini, which the model lists
// have dropped since. Model ids are not what this file tests, so every fixture starts on the
// models that v132-to-v133 and v159-to-v160 write.
function fixture(id: string) {
  return migrateV159ToV160(migrateV132ToV133(structuredClone(testSeries[id]!.config)))
}

// A UI context can read storage before the background's v121 → v122 migration
// runs. A language that fails to parse there is repaired to its default
// (`parseConfig`), which the next setting the user changes saves over the
// user's choice: a code must read as the tag the migration writes.
describe("configSchema on a config from before language tags", () => {
  it.each(Object.keys(testSeries))("reads %s as the migration writes it", (id) => {
    const config = fixture(id)
    const parsed = configSchema.safeParse(config)

    expect(parsed.error).toBeUndefined()
    expect(parsed.data).toEqual(configSchema.parse(migrate(config)))
  })

  it("reads every field that holds a language", () => {
    const config = fixture("complex-config-from-v020")
    config.translationHub = { ...config.translationHub, sourceCode: "spa", targetCode: "por" }
    config.inputTranslation = { ...config.inputTranslation, fromLang: "jpn", toLang: "cmn-Hant" }
    config.pageTranslation.page = {
      ...config.pageTranslation.page,
      autoTranslateLanguages: ["por", "cmn"],
      skipLanguages: ["yue", "zsm"],
    }

    const parsed = configSchema.parse(config)

    expect(parsed).toEqual(configSchema.parse(migrate(config)))
    expect(parsed.translationHub).toMatchObject({ sourceCode: "es", targetCode: "pt-BR" })
    expect(parsed.inputTranslation).toMatchObject({ fromLang: "ja", toLang: "zh-Hant" })
    expect(parsed.pageTranslation.page.autoTranslateLanguages).toEqual(["pt-BR", "zh-Hans"])
    expect(parsed.pageTranslation.page.skipLanguages).toEqual(["yue", "ms"])
    expect(parsed.tts.languageVoices["pt-PT"]).toBe("pt-PT-DuarteNeural")
  })

  it("still rejects a language that is neither a tag nor a known code", () => {
    const config = fixture("complex-config-from-v020")
    config.language = { ...config.language, targetCode: "xx-Unknown" }

    expect(configSchema.safeParse(config).success).toBe(false)
  })
})
