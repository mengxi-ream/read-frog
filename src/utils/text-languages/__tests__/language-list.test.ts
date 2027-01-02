import { describe, expect, it } from "vitest"
import { canBeWrittenIn, getLanguagesWrittenIn, readDeclaredLanguage } from "../language-list"

describe("readDeclaredLanguage", () => {
  it.each([
    ["en-US", "en", null],
    ["zh-TW", "zh-Hant", null],
    ["xx, de-AT", "de", null],
    ["pt-PT", "pt-BR", "pt-PT"],
    ["pt_BR", "pt-BR", "pt-BR"],
    ["prs", "fa", "fa-AF"],
    ["fa-IR", "fa", "fa"],
    // These name Portuguese and Persian, and neither of the two entries the list has for each.
    ["pt", "pt-BR", null],
    ["pt-AO", "pt-BR", null],
    ["fa", "fa", null],
  ] as const)("reads %s", (label, language, regionalEntry) => {
    expect(readDeclaredLanguage(label)).toEqual({ language, regionalEntry })
  })

  it.each([null, undefined, "", "und", "xx"])("reads nothing from %s", (label) => {
    expect(readDeclaredLanguage(label)).toBeNull()
  })
})

describe("writing systems", () => {
  it("names the one language of a script that is its own", () => {
    expect(getLanguagesWrittenIn("Hang")).toEqual(["ko"])
    expect(getLanguagesWrittenIn("Thai")).toEqual(["th"])
    expect(getLanguagesWrittenIn("CJK")).toEqual(["zh-Hans", "zh-Hant", "yue", "ja"])
  })

  it("knows the languages that are written in two", () => {
    expect(canBeWrittenIn("sr", "Cyrl")).toBe(true)
    expect(canBeWrittenIn("sr", "Latn")).toBe(true)
    expect(canBeWrittenIn("hnj", "Latn")).toBe(true)
    expect(canBeWrittenIn("ru", "Latn")).toBe(false)
  })
})
