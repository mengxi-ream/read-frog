import type { DifficultWordsSurface } from "@/utils/difficult-words/types"
import {
  PAGE_TOOLS_DIFFICULT_WORDS_STATE_TYPE,
  PAGE_TOOLS_DIFFICULT_WORDS_TYPE,
} from "@read-frog/definitions"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { difficultWordsTab } from "@/utils/difficult-words/tab-state"
import { isOfficialSitePage, onPageToolsRequest, postToPage } from "@/utils/page-tools"

/**
 * A page of readfrog.app can have a button of its own for marking: it switches
 * it as the extension's do, and the page is told how marking stands then, and
 * at every change, whoever makes it. The returned function stops.
 */
export function bindPageButton(
  setEnabled: (enabled: boolean, surface: DifficultWordsSurface) => Promise<void>,
): () => void {
  if (!isOfficialSitePage()) return () => {}
  const tellPage = () => {
    postToPage({ type: PAGE_TOOLS_DIFFICULT_WORDS_STATE_TYPE, data: difficultWordsTab.getState() })
  }
  const stopTelling = difficultWordsTab.subscribe(tellPage)
  const stopListening = onPageToolsRequest(PAGE_TOOLS_DIFFICULT_WORDS_TYPE, async ({ data }) => {
    if (data.enabled !== undefined) await setEnabled(data.enabled, ANALYTICS_SURFACE.WEBSITE)
    // Said again even when nothing changed, as for a reader who has to sign in first.
    tellPage()
  })
  return () => {
    stopTelling()
    stopListening()
  }
}
