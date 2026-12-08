import type { LanguageTag } from "@read-frog/definitions"
import type {
  ReadAloudLanguage,
  ReadAloudOrigin,
  ReadAloudSource,
} from "@/utils/read-aloud/language"
import { atom, useAtom, useAtomValue } from "jotai"
import { createContext, useCallback, useMemo } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getCurrentPageLanguage } from "@/utils/content/detected-page-language"
import { createLogger } from "@/utils/logging/logger"
import { resolveReadAloudLanguage } from "@/utils/read-aloud/language"
import { addRecentReadAloudPick } from "@/utils/read-aloud/storage"

const log = createLogger("read-aloud-language")

/**
 * The language picked in a "Read aloud in" menu, for the selection with `key`.
 * One at a time: a pick for the next selection replaces it, so a pick lasts
 * until a new selection. It isn't saved; only the list of recent picks is
 * (addRecentReadAloudPick).
 */
export const readAloudPickAtom = atom<{ key: string; language: LanguageTag } | null>(null)

/**
 * The selection a popover or card is about: its source text's speaker and its
 * card's speakers read in the selection's language.
 */
export const ReadAloudSourceContext = createContext<ReadAloudSource | null>(null)

/** What is known about where a selection came from, and the page on screen. */
export function withPageLanguage(origin: ReadAloudOrigin): ReadAloudOrigin {
  return origin.pageLanguage === undefined
    ? { ...origin, pageLanguage: getCurrentPageLanguage() }
    : origin
}

const AUTO_LANGUAGE_CACHE_SIZE = 16
const autoLanguages = new Map<string, Promise<ReadAloudLanguage>>()

/**
 * What Auto reads a selection in, worked out once per selection: the toolbar,
 * its popovers, their cards and the menus all ask, and detection may cost an
 * LLM request.
 */
export function resolveAutoLanguage(
  source: ReadAloudSource,
  enableLLM: boolean,
): Promise<ReadAloudLanguage> {
  const cacheKey = JSON.stringify([source.key, source.text, enableLLM])
  let resolved = autoLanguages.get(cacheKey)
  if (!resolved) {
    resolved = resolveReadAloudLanguage(source.text, {
      origin: withPageLanguage(source.origin),
      enableLLM,
    })
    autoLanguages.set(cacheKey, resolved)
    const oldest = autoLanguages.keys().next().value
    if (autoLanguages.size > AUTO_LANGUAGE_CACHE_SIZE && oldest !== undefined) {
      autoLanguages.delete(oldest)
    }
  }
  return resolved
}

export function resolveSelectionLanguage(
  source: ReadAloudSource,
  picked: LanguageTag | null,
  enableLLM: boolean,
): Promise<ReadAloudLanguage> {
  return picked
    ? Promise.resolve({ language: picked, source: "picked" })
    : resolveAutoLanguage(source, enableLLM)
}

export interface ReadAloudSelection {
  source: ReadAloudSource
  /** The language picked for this selection, if one was. */
  picked: LanguageTag | null
  /** What Auto reads the selection in. */
  resolveAuto: () => Promise<ReadAloudLanguage>
  /** The selection's language: the pick, else Auto's. */
  resolve: () => Promise<ReadAloudLanguage>
  /** Makes `language` the selection's language; null goes back to Auto. */
  pick: (language: LanguageTag | null) => void
}

export function useReadAloudSelection(source: ReadAloudSource): ReadAloudSelection {
  const [pickState, setPickState] = useAtom(readAloudPickAtom)
  const enableLLM = useAtomValue(configFieldsAtomMap.languageDetection).mode === "llm"
  const picked = pickState?.key === source.key ? pickState.language : null

  const resolveAuto = useCallback(() => resolveAutoLanguage(source, enableLLM), [source, enableLLM])
  const resolve = useCallback(
    () => resolveSelectionLanguage(source, picked, enableLLM),
    [source, picked, enableLLM],
  )
  const pick = useCallback(
    (language: LanguageTag | null) => {
      setPickState((current) => {
        if (language) return { key: source.key, language }
        return current?.key === source.key ? null : current
      })
      if (language) {
        void addRecentReadAloudPick(language).catch((error) =>
          log.warn("Failed to remember the picked language", { error }),
        )
      }
    },
    [setPickState, source.key],
  )

  return useMemo(
    () => ({ source, picked, resolveAuto, resolve, pick }),
    [source, picked, resolveAuto, resolve, pick],
  )
}
