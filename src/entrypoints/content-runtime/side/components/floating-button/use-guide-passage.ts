import { useSyncExternalStore } from "react"
import { URL_CHANGE_EVENT } from "@/entrypoints/content-runtime/host/listen"
import { env } from "@/env"
import { isGuideStepUrl } from "@/utils/guide/guide-url"

/** The website's guide puts this on the foreign text it gives the reader to translate. */
const PASSAGE_ATTRIBUTE = "data-read-frog-guide-passage"

function isPassageOnPage(): boolean {
  return (
    isGuideStepUrl(window.location.href) &&
    document.querySelector(`[${PASSAGE_ATTRIBUTE}]`) !== null
  )
}

/** The guide goes from step to step without loading a page, so the text comes and goes in one. */
function subscribe(listener: () => void): () => void {
  const observer = new MutationObserver(listener)
  const watchGuide = () => {
    observer.disconnect()
    if (isGuideStepUrl(window.location.href)) {
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributeFilter: [PASSAGE_ATTRIBUTE],
      })
    }
    listener()
  }
  watchGuide()
  window.addEventListener(URL_CHANGE_EVENT, watchGuide)
  return () => {
    observer.disconnect()
    window.removeEventListener(URL_CHANGE_EVENT, watchGuide)
  }
}

const never = () => () => {}

/** Whether the page is the website's guide, at the text to try translating on. */
export function useGuidePassage(enabled: boolean): boolean {
  // Any other site gets no listener at all.
  const isWatching = enabled && env.WXT_OFFICIAL_SITE_ORIGINS.includes(window.location.origin)
  return useSyncExternalStore(
    isWatching ? subscribe : never,
    () => isWatching && isPassageOnPage(),
    () => false,
  )
}
