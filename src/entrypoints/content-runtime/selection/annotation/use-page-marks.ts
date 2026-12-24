import type { LoadGloss } from "./provider"
import type { AnnotationController, LookedUpMeaning, MarkedText } from "@/utils/annotate"
import type { PageMarksRequest } from "@/utils/page-tools"
import {
  PAGE_TOOLS_MARK_MEANING_TYPE,
  PAGE_TOOLS_MARK_REMOVED_TYPE,
  PAGE_TOOLS_MARKS_TYPE,
  PAGE_TOOLS_MAX_MEANING_LENGTH,
  PAGE_TOOLS_RETRY_MEANINGS_TYPE,
} from "@read-frog/definitions"
import { useStore } from "jotai"
import { useEffect, useRef } from "react"
import { toastManager } from "@/components/ui/base-ui/toast"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { PageMarks } from "@/utils/annotate"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { promptForBuiltInAiRefusal } from "@/utils/content-runtime/built-in-ai-prompt"
import { getHostedAiReasoningChoice } from "@/utils/hosted-ai/reasoning"
import { getBuiltInAiRefusalKind } from "@/utils/hosted-ai/refusal"
import { i18n } from "@/utils/i18n"
import { createLimiter } from "@/utils/limiter"
import {
  deliverPageToolsRequest,
  isOfficialSitePage,
  onPageToolsRequest,
  postToPage,
} from "@/utils/page-tools"
import { truncateText } from "@/utils/truncate-text"
import { selectionToolbarTranslateRequestAtom } from "../selection-toolbar/atoms"
import { checkSelectionTranslateProvider } from "../selection-toolbar/translate-button/dispatch"
import { getKnownMeaning, getMeaningKey, loadMeaningOnce } from "./meaning-cache"

/** One toast for all of a page's marks: they fail together, as they load together. */
const FAILED_TOAST_ID = "page-marks-failed"

/** A page hands over a whole article's words at once: more than this, and some providers refuse. */
const MAX_LOADING = 3
const limit = createLimiter(MAX_LOADING)

function toastFailure(title: string, description?: string) {
  toastManager.add({
    id: FAILED_TOAST_ID,
    type: "error",
    title,
    ...(description && { description }),
  })
}

/**
 * The marks a page of readfrog.app handed over, drawn among the reader's own
 * annotations, and their meanings, which the page is told of. The page asked
 * for them, not the reader: where one doesn't come, the mark stays, and a
 * toast says why, never a dialog. That the reader is not signed in, the page
 * says.
 */
export function usePageMarks(getController: () => AnnotationController, loadGloss: LoadGloss) {
  const store = useStore()
  const pageMarksRef = useRef<PageMarks | null>(null)

  useEffect(() => {
    if (!isOfficialSitePage()) return undefined

    const onFailed = (error?: unknown) => {
      void promptForBuiltInAiRefusal(error, {
        feature: "selectionTranslation",
        analyticsFeature: ANALYTICS_FEATURE.WORD_ANNOTATION,
        trigger: "auto",
        mayOpenDialog: () => false,
      }).then((prompted) => {
        if (prompted) return
        toastFailure(
          i18n.t("annotation.failed"),
          error instanceof Error ? error.message : undefined,
        )
      })
    }

    const lookUp = async (marked: MarkedText): Promise<LookedUpMeaning> => {
      const refusal: Pick<LookedUpMeaning, "needsSignIn"> = {}
      const meaning = await loadGloss({
        text: marked.text,
        paragraphs: [marked.paragraph],
        sentence: marked.sentence,
        surface: ANALYTICS_SURFACE.WEBSITE,
        onFailed: (error) => {
          // The page offers the way to sign in itself.
          if (getBuiltInAiRefusalKind(error) === "logIn") refusal.needsSignIn = true
          else onFailed(error)
        },
      })
      return { meaning, ...refusal }
    }

    const loadMeaning = async (
      marked: MarkedText,
      isWanted: () => boolean,
    ): Promise<LookedUpMeaning> => {
      const { provider, ...request } = store.get(selectionToolbarTranslateRequestAtom)
      const precheck = checkSelectionTranslateProvider(provider)
      if (!provider || precheck) {
        toastFailure(i18n.t(`options.selectionToolbar.errors.${precheck!}` as const))
        return { meaning: null }
      }
      const reasoning =
        provider.kind === "system"
          ? getHostedAiReasoningChoice(
              store.get(configFieldsAtomMap.builtInAi),
              provider.model,
              "selectionTranslation",
            )
          : undefined
      const key = await getMeaningKey(marked, { ...request, provider }, reasoning)
      const known = await getKnownMeaning(key)
      if (known) return known
      return await limit(async () =>
        isWanted() ? await loadMeaningOnce(key, () => lookUp(marked)) : { meaning: null },
      )
    }

    const pageMarks = new PageMarks(getController(), {
      loadMeaning,
      onMeaning: (id, { meaning, ...rest }) =>
        postToPage({
          type: PAGE_TOOLS_MARK_MEANING_TYPE,
          data: {
            id,
            meaning: meaning && truncateText(meaning, PAGE_TOOLS_MAX_MEANING_LENGTH),
            ...rest,
          },
        }),
      onTakenAway: (id) => postToPage({ type: PAGE_TOOLS_MARK_REMOVED_TYPE, data: { id } }),
    })
    pageMarksRef.current = pageMarks

    let last: PageMarksRequest | null = null
    const stop = [
      onPageToolsRequest(PAGE_TOOLS_MARKS_TYPE, (request) => {
        last = request
        pageMarks.set(request.data.marks)
      }),
      onPageToolsRequest(PAGE_TOOLS_RETRY_MEANINGS_TYPE, () => pageMarks.retryMeanings()),
    ]
    return () => {
      for (const each of stop) each()
      pageMarks.dispose()
      pageMarksRef.current = null
      // Mounted again, as after a change of the interface language, this draws them again:
      // the page doesn't know they were gone.
      if (last) deliverPageToolsRequest(last)
    }
  }, [getController, loadGloss, store])

  return pageMarksRef
}
