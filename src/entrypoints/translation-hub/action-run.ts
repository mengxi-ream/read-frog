import type { HubActionRun } from "./atoms"
import type { CustomActionRequest } from "@/components/custom-action/atoms"
import type { SurfaceByFeature } from "@/types/analytics"
import { useAtomValue, useSetAtom } from "jotai"
import { normalizeSelectedText } from "@/entrypoints/content-runtime/selection/utils"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { pastedTextPageSource } from "@/utils/page-source"
import { canWriteText } from "@/utils/read-aloud/language"
import { collectTextControlParagraphs } from "@/utils/text-control-paragraphs"
import { sourceLangCodeAtom, startHubActionRunAtom, targetLangCodeAtom } from "./atoms"

const PARAGRAPH_SEPARATOR = "\n\n"

export interface TextControlSelection {
  value: string
  start: number
  end: number
}

/**
 * Runs an AI action on the text selected in the input, with the hub's languages, and shows
 * its results. A selection of only whitespace runs nothing.
 */
export function useRunHubAction() {
  const startRun = useSetAtom(startHubActionRunAtom)
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const sourceLanguage = useAtomValue(sourceLangCodeAtom)
  const targetLanguage = useAtomValue(targetLangCodeAtom)

  return (actionId: string, { value, start, end }: TextControlSelection) => {
    const selectionText = value.slice(start, end)
    if (!normalizeSelectedText(selectionText)) return
    const paragraphs = collectTextControlParagraphs({
      value,
      selectionStart: start,
      selectionEnd: end,
    })
    startRun({
      actionId,
      actionName: findSelectionToolbarAction(selectionToolbar, actionId)?.name ?? "",
      inputText: value,
      selectionText,
      paragraphsText: paragraphs.join(PARAGRAPH_SEPARATOR),
      sourceLanguage,
      targetLanguage,
    })
  }
}

/**
 * One card's request for a run. The input has no page: the run's text stands for it, and its
 * notes are saved without an origin.
 */
export function createHubActionRequest(
  run: HubActionRun,
  surface: SurfaceByFeature["translation_hub"],
): CustomActionRequest {
  const cleanSelection = normalizeSelectedText(run.selectionText)
  return {
    actionId: run.actionId,
    selectionText: run.selectionText,
    cleanSelection,
    contextText: run.paragraphsText || cleanSelection,
    page: pastedTextPageSource(run.inputText),
    targetCode: run.targetLanguage,
    surface,
    noteOrigin: null,
    readAloud: getHubActionReadAloudSource(run),
    sessionKey: run.id,
    rerunNonce: 0,
  }
}

/** The selection in the hub's source language when its script can write it, else detected. */
export function getHubActionReadAloudSource(run: HubActionRun): CustomActionRequest["readAloud"] {
  const text = normalizeSelectedText(run.selectionText)
  return {
    key: `translation-hub-action:${run.id}`,
    text,
    origin: {
      language:
        run.sourceLanguage !== "auto" && canWriteText(run.sourceLanguage, text)
          ? run.sourceLanguage
          : null,
      paragraph: run.paragraphsText || null,
      pageLanguage: null,
    },
  }
}
