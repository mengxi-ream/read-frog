import type { LoadGloss } from "./provider"
import type { AnnotationController, LookedUpMeaning, MarkedText } from "@/utils/annotate"
import type { PageMarksRequest } from "@/utils/page-tools"
import {
  PAGE_TOOLS_MARK_MEANING_TYPE,
  PAGE_TOOLS_MARK_REMOVED_TYPE,
  PAGE_TOOLS_MARKS_TYPE,
  PAGE_TOOLS_MAX_MEANING_LENGTH,
  PAGE_TOOLS_PROMPT_SIGN_IN_TYPE,
  PAGE_TOOLS_RETRY_MEANINGS_TYPE,
} from "@read-frog/definitions"
import { dequal } from "dequal"
import { atom, useStore } from "jotai"
import { useEffect, useRef } from "react"
import { toastManager } from "@/components/ui/base-ui/toast"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { PageMarks } from "@/utils/annotate"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { promptForBuiltInAiRefusal } from "@/utils/content-runtime/built-in-ai-prompt"
import { isExtensionContextInvalidatedError } from "@/utils/error/extension-context"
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

/** Marks looked up together. */
interface Batch {
  /**
   * What the rest are answered with, unasked, once one was refused to a guest, for the quota or
   * for the key: they would be too, and the prompt is counted each time.
   */
  refused: LookedUpMeaning | null
}

/** Meanings come from selection translation's provider. */
const meaningProviderIdAtom = atom((get) => get(selectionToolbarTranslateRequestAtom).provider?.id)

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
 * toast says why, never a dialog. That the reader is not signed in, only the
 * page is told, and it says when to ask them to.
 */
export function usePageMarks(getController: () => AnnotationController, loadGloss: LoadGloss) {
  const store = useStore()
  const pageMarksRef = useRef<PageMarks | null>(null)

  useEffect(() => {
    if (!isOfficialSitePage()) return undefined

    const prompt = {
      feature: "selectionTranslation",
      analyticsFeature: ANALYTICS_FEATURE.WORD_ANNOTATION,
    } as const
    let signInRefusal: unknown
    let batch: Batch = { refused: null }
    const startBatch = () => {
      batch = { refused: null }
    }

    const onFailed = (error?: unknown) => {
      void promptForBuiltInAiRefusal(error, {
        ...prompt,
        trigger: "auto",
        mayOpenDialog: () => false,
      }).then((prompted) => {
        if (prompted) return
        const message = error instanceof Error ? error.message : undefined
        toastFailure(
          i18n.t("annotation.failed"),
          isExtensionContextInvalidatedError(error)
            ? i18n.t("translation.extensionContextInvalidated")
            : message,
        )
      })
    }

    const lookUp = async (marked: MarkedText, own: Batch): Promise<LookedUpMeaning> => {
      const meaning = await loadGloss({
        text: marked.text,
        paragraphs: [marked.paragraph],
        sentence: marked.sentence,
        surface: ANALYTICS_SURFACE.WEBSITE,
        onFailed: (error) => {
          if (own.refused) return
          const kind = getBuiltInAiRefusalKind(error)
          if (kind === "logIn") {
            own.refused = { meaning: null, needsSignIn: true }
            signInRefusal = error
            return
          }
          const reason = classifyFailureReason(error)
          if (kind === "upgrade" || reason === "missing_api_key" || reason === "provider_auth") {
            own.refused = { meaning: null }
          }
          onFailed(error)
        },
      })
      return meaning === null && own.refused ? own.refused : { meaning }
    }

    const readSettings = () => {
      const request = store.get(selectionToolbarTranslateRequestAtom)
      const { provider } = request
      const reasoning =
        provider?.kind === "system"
          ? getHostedAiReasoningChoice(
              store.get(configFieldsAtomMap.builtInAi),
              provider.model,
              "selectionTranslation",
            )
          : undefined
      return { request, reasoning }
    }

    const loadMeaning = async (
      marked: MarkedText,
      isWanted: () => boolean,
    ): Promise<LookedUpMeaning> => {
      const own = batch
      const settings = readSettings()
      const { provider, ...request } = settings.request
      const precheck = checkSelectionTranslateProvider(provider)
      if (!provider || precheck) {
        toastFailure(i18n.t(`options.selectionToolbar.errors.${precheck!}` as const))
        return { meaning: null }
      }
      // The look-up reads them anew: its meaning is not to be kept under the key of the old ones.
      const areChanged = () => !dequal(readSettings(), settings)
      const key = await getMeaningKey(marked, { ...request, provider }, settings.reasoning)
      const lookedUp =
        (await getKnownMeaning(key)) ??
        (await limit(async () =>
          isWanted() && !areChanged()
            ? (own.refused ?? (await loadMeaningOnce(key, () => lookUp(marked, own))))
            : { meaning: null },
        ))
      // `retryMeanings` leaves out what is still on its way, as this was.
      return lookedUp.meaning === null && isWanted() && areChanged()
        ? await loadMeaning(marked, isWanted)
        : lookedUp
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

    const retryMeanings = () => {
      startBatch()
      pageMarks.retryMeanings()
    }

    let last: PageMarksRequest | null = null
    const stop = [
      onPageToolsRequest(PAGE_TOOLS_MARKS_TYPE, (request) => {
        last = request
        startBatch()
        pageMarks.set(request.data.marks)
      }),
      onPageToolsRequest(PAGE_TOOLS_RETRY_MEANINGS_TYPE, retryMeanings),
      onPageToolsRequest(PAGE_TOOLS_PROMPT_SIGN_IN_TYPE, () => {
        void promptForBuiltInAiRefusal(signInRefusal, { ...prompt, trigger: "user" })
      }),
      // So the dialog needs no retry of its own, and any other switch fills the page in too.
      store.sub(meaningProviderIdAtom, retryMeanings),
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
