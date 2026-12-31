import { getLanguageDirection, LANGUAGE_TAGS } from "@read-frog/definitions"
import { describe, expect, it } from "vitest"
import { getLanguageDirectionAndLang } from "../language-direction"

const RTL_LANGUAGE_TAGS = LANGUAGE_TAGS.filter((tag) => getLanguageDirection(tag) === "rtl")

describe("getLanguageDirectionAndLang", () => {
  it("returns rtl and mapped lang for Arabic", () => {
    expect(getLanguageDirectionAndLang("ar")).toEqual({ dir: "rtl", lang: "ar" })
  })

  it("returns rtl for Hebrew", () => {
    const result = getLanguageDirectionAndLang("he")

    expect(result.dir).toBe("rtl")
    expect(result.lang).toBe("he")
  })

  it("returns rtl for Persian", () => {
    expect(getLanguageDirectionAndLang("fa")).toEqual({ dir: "rtl", lang: "fa" })
  })

  it.each(RTL_LANGUAGE_TAGS)("returns rtl for every supported RTL language (%s)", (tag) => {
    expect(getLanguageDirectionAndLang(tag)).toEqual({ dir: "rtl", lang: tag })
  })

  it("returns ltr and mapped lang for English", () => {
    expect(getLanguageDirectionAndLang("en")).toEqual({ dir: "ltr", lang: "en" })
  })
})
