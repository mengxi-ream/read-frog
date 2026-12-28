import {
  PAGE_TOOLS_SAVE_WORDS_STATE_TYPE,
  PAGE_TOOLS_SAVE_WORDS_TYPE,
} from "@read-frog/definitions"
import { useStore } from "jotai"
import { useEffect } from "react"
import { isOfficialSitePage, onPageToolsRequest, postToPage } from "@/utils/page-tools"
import { WordSaver } from "./word-saver"

/** Saves the words a page of readfrog.app sends, and tells it how far that has come. */
export function useSaveWords() {
  const store = useStore()

  useEffect(() => {
    if (!isOfficialSitePage()) return undefined
    const saver = new WordSaver(store)
    return onPageToolsRequest(PAGE_TOOLS_SAVE_WORDS_TYPE, ({ data: { requestId, words } }) => {
      void saver.save(words, (state) =>
        postToPage({
          type: PAGE_TOOLS_SAVE_WORDS_STATE_TYPE,
          data: { requestId, ...state },
        }),
      )
    })
  }, [store])
}
