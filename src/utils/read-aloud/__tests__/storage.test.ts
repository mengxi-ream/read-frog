import { afterEach, describe, expect, it } from "vitest"
import { storage } from "#imports"
import {
  addRecentReadAloudPick,
  getRecentPageLanguages,
  getRecentReadAloudPicks,
  recordPageLanguage,
  RECENT_PAGE_LANGUAGES_LIMIT,
  RECENT_PICKS_LIMIT,
} from "../storage"

afterEach(async () => {
  await storage.removeItems(["local:readAloudRecentPicks", "local:readAloudRecentPageLanguages"])
})

describe("recent read-aloud picks", () => {
  it("keeps the newest first, each once, and only the last five", async () => {
    for (const language of ["nl", "de", "nl", "fr", "it", "es", "ja"] as const) {
      await addRecentReadAloudPick(language)
    }

    const picks = await getRecentReadAloudPicks()
    expect(picks).toHaveLength(RECENT_PICKS_LIMIT)
    expect(picks).toEqual(["ja", "es", "it", "fr", "nl"])
  })

  it("ignores what is stored there that is not a language", async () => {
    await storage.setItem("local:readAloudRecentPicks", ["nl", "klingon", 3])

    await expect(getRecentReadAloudPicks()).resolves.toEqual(["nl"])
  })
})

describe("recent page languages", () => {
  it("keeps the last fifty, oldest first, even when pages report at once", async () => {
    await Promise.all(
      Array.from({ length: RECENT_PAGE_LANGUAGES_LIMIT + 2 }, (_, index) =>
        recordPageLanguage(index % 2 === 0 ? "en" : "nl"),
      ),
    )

    const languages = await getRecentPageLanguages()
    expect(languages).toHaveLength(RECENT_PAGE_LANGUAGES_LIMIT)
    expect(languages.at(-1)).toBe("nl")
    expect(languages.at(0)).toBe("en")
  })
})
