import type { ReactNode } from "react"
import type {
  SelectionSession,
  SelectionToolbarTranslateRequestSlice,
} from "../selection-toolbar/atoms"
import type { AnalyticsFailureReason, AnalyticsSurface, SurfaceByFeature } from "@/types/analytics"
import type { AnnotateFailure, AnnotationController } from "@/utils/annotate"
import type { SentenceAround } from "@/utils/host/translate/word-in-sentence"
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai"
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react"
import { toastManager } from "@/components/ui/base-ui/toast"
import { isAbortError } from "@/components/ui/selection-popover/inline-error"
import { useFeatureOn } from "@/hooks/use-feature-on"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { createFeatureUsageContext, trackFeatureUsed } from "@/utils/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { classifyResolvedProvider } from "@/utils/analytics-provider"
import {
  disposeAnnotationController,
  getAnnotationController,
  readMarkedText,
  readPageHighlights,
} from "@/utils/annotate"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import {
  getAnnotationModeShortcut,
  getAnnotationShortcut,
  MAX_ANNOTATION_TEXT_LENGTH,
} from "@/utils/constants/selection"
import { promptForBuiltInAiRefusal } from "@/utils/content-runtime/built-in-ai-prompt"
import { prepareTranslationText } from "@/utils/host/translate/text-preparation"
import { putWordInSentence, takeWordFromSentence } from "@/utils/host/translate/word-in-sentence"
import { i18n } from "@/utils/i18n"
import { onMessage } from "@/utils/message"
import { toSelectionPromptContext } from "@/utils/prompts/selection-context"
import {
  isSelectionToolbarOpenAtom,
  selectionToolbarTranslateRequestAtom,
} from "../selection-toolbar/atoms"
import {
  checkSelectionTranslateProvider,
  translateSelection,
} from "../selection-toolbar/translate-button/dispatch"
import { useSelectionShortcuts } from "../selection-toolbar/use-selection-shortcuts"
import { toLiveRange } from "../utils"
import { annotationModeAtom } from "./atoms"
import { useAnnotationModeShortcut } from "./use-mode-shortcut"
import { usePageMarks } from "./use-page-marks"

export type AnnotateSurface = Extract<
  AnalyticsSurface,
  "selection_toolbar" | "shortcut" | "annotation_mode"
>

interface AnnotationContextValue {
  /** The slot is on, and the toolbar with it. */
  enabled: boolean
  mode: boolean
  setMode: (mode: boolean) => void
  /** How many annotations the page has. */
  count: number
  /** Annotates the session's selection. False when nothing was annotated. */
  annotate: (session: SelectionSession | null, surface: AnnotateSurface) => boolean
}

const AnnotationContext = createContext<AnnotationContextValue | null>(null)

// The toasts' keys, all without substitutions.
type WarningKey =
  | "annotation.noTextSelected"
  | "annotation.unsupportedPlace"
  | "annotation.tooLong"
  | "annotation.multipleParagraphs"
  | "annotation.translatedTextUnsupported"
  | "annotation.failed"
  | "options.selectionToolbar.errors.providerUnavailable"
  | "options.selectionToolbar.errors.providerDisabled"

const FAILURE_MESSAGE_KEYS: Record<AnnotateFailure, WarningKey> = {
  noBlock: "annotation.unsupportedPlace",
  multiBlock: "annotation.multipleParagraphs",
  translated: "annotation.translatedTextUnsupported",
  empty: "annotation.noTextSelected",
}

function warn(key: WarningKey) {
  toastManager.add({ type: "error", title: i18n.t(key) })
}

const EMPTY: never[] = []

/** What a meaning is loaded for, and what to do when none comes. */
export interface GlossRequest {
  /** The annotated text as the page or the selection gave it. */
  text: string
  /** The paragraph(s) it is in. */
  paragraphs: readonly string[]
  /** What of its sentence stands around it. */
  sentence: SentenceAround
  surface: SurfaceByFeature["word_annotation"]
  /** Aborted once the meaning is not wanted any more. */
  signal?: AbortSignal
  /** With no error where the provider answered nothing. Not called once aborted. */
  onFailed: (error?: unknown) => void
}

/** Resolves with null where none came. */
export type LoadGloss = (request: GlossRequest) => Promise<string | null>

/** The machine translators given a word in its sentence, which they were tried with. */
const READS_SENTENCES: ReadonlySet<string> = new Set(["google-translate", "microsoft-translate"])

function usageOf(
  surface: SurfaceByFeature["word_annotation"],
  preparedText: string,
  { provider, language }: SelectionToolbarTranslateRequestSlice,
) {
  return {
    ...createFeatureUsageContext(ANALYTICS_FEATURE.WORD_ANNOTATION, surface),
    ...classifyResolvedProvider(provider),
    char_count: preparedText.length,
    target_language: language.targetCode,
  }
}

// One controller for the page, and the reader's one way to annotate on it: from
// the toolbar's pen, its key, or annotation mode. A page of readfrog.app has its
// marks drawn on it too (`usePageMarks`). The meaning comes from the translate
// button's provider, which is asked for one that fits between the lines.
function useAnnotationController(): AnnotationContextValue {
  const store = useStore()
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  // Subscribed for the re-render; `annotate` reads the store itself, so a retry right
  // after a provider switch runs on the new provider.
  useAtomValue(selectionToolbarTranslateRequestAtom)
  const [mode, setModeState] = useAtom(annotationModeAtom)
  const setIsSelectionToolbarOpen = useSetAtom(isSelectionToolbarOpenAtom)
  const enabled = useFeatureOn("selectionToolbar.annotation")
  const controllerRef = useRef<AnnotationController | null>(null)
  const inFlight = useRef(new Map<string, AbortController>())

  const getController = useCallback(() => {
    controllerRef.current ??= getAnnotationController({
      removeLabel: i18n.t("annotation.remove"),
    })
    return controllerRef.current
  }, [])

  // A gloss on its way to an annotation the reader removed is not wanted;
  // on unmount, none of them are.
  useEffect(() => {
    const controller = getController()
    const pending = inFlight.current
    const unsubscribe = controller.registry.subscribe(() => {
      for (const [id, abort] of pending) {
        if (!controller.registry.get(id)) {
          abort.abort()
          pending.delete(id)
        }
      }
    })
    return () => {
      unsubscribe()
      for (const abort of pending.values()) abort.abort()
      pending.clear()
      controllerRef.current = null
      disposeAnnotationController()
    }
  }, [getController])

  const subscribe = useCallback(
    (listener: () => void) => getController().registry.subscribe(listener),
    [getController],
  )
  const records = useSyncExternalStore(
    subscribe,
    () => getController().registry.all(),
    () => EMPTY,
  )

  const setMode = useCallback(
    (next: boolean) => {
      setModeState(next && enabled)
    },
    [enabled, setModeState],
  )

  useEffect(() => {
    if (!enabled && mode) setModeState(false)
  }, [enabled, mode, setModeState])

  // Esc leaves the mode: with the toolbar out of the way, the pill is the
  // only other way out.
  useEffect(() => {
    if (!mode) return undefined
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      setModeState(false)
    }
    window.addEventListener("keydown", handleKeydown)
    return () => window.removeEventListener("keydown", handleKeydown)
  }, [mode, setModeState])

  // The mode's own key, in and out, for a reader who would rather not open the
  // toolbar for its switch. Going in closes the toolbar, as the switch does.
  useAnnotationModeShortcut(
    enabled ? getAnnotationModeShortcut(selectionToolbar.annotation) : undefined,
    () => {
      setModeState(!mode)
      if (!mode) setIsSelectionToolbarOpen(false)
    },
  )

  const loadGloss: LoadGloss = useCallback(
    async ({ text, paragraphs, sentence, surface, signal, onFailed }) => {
      const translateRequest = store.get(selectionToolbarTranslateRequestAtom)
      const provider = translateRequest.provider!
      const preparedText = prepareTranslationText(text)
      const inSentence =
        provider.kind === "local" && READS_SENTENCES.has(provider.config.provider)
          ? putWordInSentence(preparedText, sentence)
          : null
      const usage = usageOf(surface, preparedText, translateRequest)
      const failed = (failure_reason: AnalyticsFailureReason, error?: unknown) => {
        onFailed(error)
        void trackFeatureUsed({ ...usage, outcome: "failure", failure_reason })
        return null
      }
      try {
        const { output } = await translateSelection({
          preparedText: inSentence ?? preparedText,
          provider,
          translateRequest,
          selectionContext: toSelectionPromptContext(paragraphs, text, sentence),
          registerAbortController: (abort) => {
            signal?.addEventListener("abort", () => abort.abort(), { once: true })
          },
        })
        if (signal?.aborted) return null
        const gloss = (inSentence === null ? output : takeWordFromSentence(output)).trim()
        if (gloss === "") return failed("invalid_output")
        void trackFeatureUsed({ ...usage, outcome: "success" })
        return gloss
      } catch (error) {
        // The machine translators' requests are not aborted: they can fail afterwards.
        if (signal?.aborted || isAbortError(error)) return null
        return failed(classifyFailureReason(error), error)
      }
    },
    [store],
  )

  const pageMarks = usePageMarks(getController, loadGloss)

  // The side panel's Chat asks for them, to send with a message.
  useEffect(
    () =>
      onMessage("getPageHighlights", () => [
        ...readPageHighlights(getController().registry),
        ...(pageMarks.current?.highlights() ?? []),
      ]),
    [getController, pageMarks],
  )

  const annotate = useCallback(
    function annotateSelection(
      session: SelectionSession | null,
      surface: AnnotateSurface,
    ): boolean {
      const translateRequest = store.get(selectionToolbarTranslateRequestAtom)
      const snapshot = session?.selectionSnapshot
      if (!snapshot || snapshot.text === "") {
        warn("annotation.noTextSelected")
        return false
      }
      if (snapshot.textControl || snapshot.ranges.length === 0) {
        warn("annotation.unsupportedPlace")
        return false
      }
      if (snapshot.text.length > MAX_ANNOTATION_TEXT_LENGTH) {
        warn("annotation.tooLong")
        return false
      }
      const precheck = checkSelectionTranslateProvider(translateRequest.provider)
      if (precheck) {
        warn(`options.selectionToolbar.errors.${precheck}` as const)
        return false
      }

      let range: Range
      try {
        range = toLiveRange(snapshot.ranges[0]!)
      } catch {
        warn("annotation.unsupportedPlace")
        return false
      }

      const controller = getController()
      const result = controller.annotate(range)
      if (!result.ok) {
        warn(FAILURE_MESSAGE_KEYS[result.reason])
        return false
      }
      // The selection's own highlight paints over the mark; the mark is the
      // point now. A page may have dropped the range already, and collapsing
      // an empty selection throws.
      const selection = window.getSelection()
      if (selection && selection.rangeCount > 0) selection.collapseToEnd()

      const { record } = result
      if (!record.glossFits) {
        // The block cannot make room between its lines: the mark stands alone.
        controller.setGloss(record.id, "")
        toastManager.add({ type: "info", title: i18n.t("annotation.markOnly") })
        void trackFeatureUsed({
          ...usageOf(surface, prepareTranslationText(snapshot.text), translateRequest),
          outcome: "success",
        })
        return true
      }

      const abort = new AbortController()
      inFlight.current.set(record.id, abort)
      void loadGloss({
        text: snapshot.text,
        paragraphs: session.contextSnapshot.paragraphs,
        sentence: readMarkedText(record.block, record.start, record.end).sentence,
        surface,
        signal: abort.signal,
        onFailed: (error) => {
          controller.remove(record.id)
          if (error === undefined) {
            warn("annotation.failed")
            return
          }
          // A guest is asked to log in and a spent pool to upgrade; either can switch
          // selection translation, whose provider annotation runs on, to machine
          // translation, and the word is annotated again.
          void promptForBuiltInAiRefusal(error, {
            feature: "selectionTranslation",
            analyticsFeature: ANALYTICS_FEATURE.WORD_ANNOTATION,
            trigger: "user",
            retry: () => {
              annotateSelection(session, surface)
            },
          }).then((prompted) => {
            if (prompted) return
            const message = error instanceof Error && error.message ? error.message : ""
            toastManager.add({
              type: "error",
              title: i18n.t("annotation.failed"),
              ...(message ? { description: message } : {}),
            })
          })
        },
      }).then((gloss) => {
        inFlight.current.delete(record.id)
        if (gloss !== null) controller.setGloss(record.id, gloss)
      })
      return true
    },
    [getController, loadGloss, store],
  )

  // The key annotates like the pen; with nothing selected it lets the page
  // have the keystroke rather than complain. Nothing selected means on the
  // page now: the toolbar keeps the session it recorded after the pen
  // collapsed the selection, and that word is annotated already.
  useSelectionShortcuts(
    { annotate: enabled ? getAnnotationShortcut(selectionToolbar.annotation) : undefined },
    (_, session) => {
      if (window.getSelection()?.isCollapsed !== false) return false
      if (!session?.selectionSnapshot.text) return false
      return annotate(session, ANALYTICS_SURFACE.SHORTCUT)
    },
  )

  return useMemo(
    () => ({ enabled, mode: mode && enabled, setMode, count: records.length, annotate }),
    [annotate, enabled, mode, records.length, setMode],
  )
}

export function AnnotationProvider({ children }: { children: ReactNode }) {
  const value = useAnnotationController()
  return <AnnotationContext value={value}>{children}</AnnotationContext>
}

const NO_ANNOTATION: AnnotationContextValue = {
  enabled: false,
  mode: false,
  setMode: () => {},
  count: 0,
  annotate: () => false,
}

/**
 * Where there is no page to annotate, as in the side panel, whose text is the extension's own:
 * the toolbar has no annotation slot, and annotation mode and its key are off.
 */
export function NoAnnotationProvider({ children }: { children: ReactNode }) {
  return <AnnotationContext value={NO_ANNOTATION}>{children}</AnnotationContext>
}

export function useAnnotation(): AnnotationContextValue {
  const context = use(AnnotationContext)
  if (!context) {
    throw new Error("Annotation must be used within AnnotationProvider.")
  }
  return context
}
