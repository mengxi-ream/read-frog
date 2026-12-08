import type { LanguageTag } from "@read-frog/definitions"
import { languageTagSchema } from "@read-frog/definitions"
import { storage } from "#imports"

// Kept on this device only: not in config, so never synced.
const RECENT_PICKS_KEY = "local:readAloudRecentPicks"
const RECENT_PAGE_LANGUAGES_KEY = "local:readAloudRecentPageLanguages"

export const RECENT_PICKS_LIMIT = 5
export const RECENT_PAGE_LANGUAGES_LIMIT = 50

async function readLanguages(key: typeof RECENT_PICKS_KEY | typeof RECENT_PAGE_LANGUAGES_KEY) {
  const stored = await storage.getItem<unknown>(key)
  if (!Array.isArray(stored)) return []
  return stored.filter((value): value is LanguageTag => languageTagSchema.safeParse(value).success)
}

/** Languages picked in a "Read aloud in" menu, newest first. */
export function getRecentReadAloudPicks(): Promise<LanguageTag[]> {
  return readLanguages(RECENT_PICKS_KEY)
}

export async function addRecentReadAloudPick(language: LanguageTag): Promise<void> {
  const picks = await getRecentReadAloudPicks()
  await storage.setItem(
    RECENT_PICKS_KEY,
    [language, ...picks.filter((pick) => pick !== language)].slice(0, RECENT_PICKS_LIMIT),
  )
}

/** The languages of recently opened pages, oldest first. Only the codes: no addresses. */
export function getRecentPageLanguages(): Promise<LanguageTag[]> {
  return readLanguages(RECENT_PAGE_LANGUAGES_KEY)
}

let pageLanguageWrites = Promise.resolve()

export function recordPageLanguage(language: LanguageTag): Promise<void> {
  // One write at a time: pages report as they load, and a write that read the
  // list before another one landed would drop that one.
  const write = pageLanguageWrites.then(async () => {
    const languages = await getRecentPageLanguages()
    await storage.setItem(
      RECENT_PAGE_LANGUAGES_KEY,
      [...languages, language].slice(-RECENT_PAGE_LANGUAGES_LIMIT),
    )
  })
  pageLanguageWrites = write.catch(() => {})
  return write
}
