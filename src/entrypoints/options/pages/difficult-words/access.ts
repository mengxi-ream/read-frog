import type { DifficultWordsAccess } from "@/utils/difficult-words/types"
import { useDifficultWordsAccess } from "@/utils/difficult-words/tab-state"

export const DIFFICULT_WORDS_ROUTE = "/difficult-words"

/**
 * Whether difficult words shows to this account: while it is in testing, not to an account
 * the server keeps it from. A signed-out reader sees it, with the way to log in where it is
 * used; so does one whose check failed.
 */
export function isDifficultWordsShownFor(access: DifficultWordsAccess | undefined): boolean {
  return access !== undefined && access !== "denied"
}

/**
 * `isDifficultWordsShownFor`, asked afresh once per settings page, where a new grant is looked
 * for. Asked with the feature switched off as well, since simple mode lists its switch.
 */
export function useIsDifficultWordsOpen() {
  const access = useDifficultWordsAccess(true, { fresh: true })
  return isDifficultWordsShownFor(access.data)
}
