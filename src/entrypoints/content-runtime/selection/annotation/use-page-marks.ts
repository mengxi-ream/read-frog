import type { LoadGloss } from "./provider"
import type { AnnotationController, AnnotationRecord } from "@/utils/annotate"
import type { PageMarksRequest } from "@/utils/page-tools"
import { PAGE_TOOLS_MARK_REMOVED_TYPE, PAGE_TOOLS_MARKS_TYPE } from "@read-frog/definitions"
import { useStore } from "jotai"
import { useEffect, useRef } from "react"
import { toastManager } from "@/components/ui/base-ui/toast"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { PageMarks } from "@/utils/annotate"
import { getBlockText } from "@/utils/annotate/text-offsets"
import { promptForBuiltInAiRefusal } from "@/utils/content-runtime/built-in-ai-prompt"
import { i18n } from "@/utils/i18n"
import {
  deliverPageToolsRequest,
  isOfficialSitePage,
  onPageToolsRequest,
  postToPage,
} from "@/utils/page-tools"
import { selectionToolbarTranslateRequestAtom } from "../selection-toolbar/atoms"
import { checkSelectionTranslateProvider } from "../selection-toolbar/translate-button/dispatch"

/** One toast for all of a page's marks: they fail together, as they load together. */
const FAILED_TOAST_ID = "page-marks-failed"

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
 * annotations. The page asked for their meanings, not the reader: where one
 * doesn't come, the mark stays, and a toast says why, never a dialog.
 */
export function usePageMarks(getController: () => AnnotationController, loadGloss: LoadGloss) {
  const store = useStore()
  const pageMarksRef = useRef<PageMarks | null>(null)

  useEffect(() => {
    if (!isOfficialSitePage()) return undefined
    const controller = getController()

    const load = async (record: AnnotationRecord): Promise<string | null> => {
      if (!record.glossFits || !controller.registry.get(record.id)) return null
      const precheck = checkSelectionTranslateProvider(
        store.get(selectionToolbarTranslateRequestAtom).provider,
      )
      if (precheck) {
        toastFailure(i18n.t(`options.selectionToolbar.errors.${precheck}` as const))
        return null
      }
      return await loadGloss(record, {
        text: record.surface,
        paragraphs: [getBlockText(record.block)],
        surface: ANALYTICS_SURFACE.WEBSITE,
        onFailed: (error) => {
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
        },
      })
    }

    // One after another: a page hands over a whole article's words at once, and a
    // provider asked for them all together refuses some.
    let loading: Promise<unknown> = Promise.resolve()
    const pageMarks = new PageMarks(controller, {
      loadMeaning: (record) => {
        const meaning = loading.then(() => load(record))
        loading = meaning
        return meaning
      },
      onTakenAway: (id) => postToPage({ type: PAGE_TOOLS_MARK_REMOVED_TYPE, data: { id } }),
    })
    pageMarksRef.current = pageMarks

    let last: PageMarksRequest | null = null
    const stop = onPageToolsRequest(PAGE_TOOLS_MARKS_TYPE, (request) => {
      last = request
      pageMarks.set(request.data.marks)
    })
    return () => {
      stop()
      pageMarks.dispose()
      pageMarksRef.current = null
      // Mounted again, as after a change of the interface language, this draws them again:
      // the page doesn't know they were gone.
      if (last) deliverPageToolsRequest(last)
    }
  }, [getController, loadGloss, store])

  return pageMarksRef
}
