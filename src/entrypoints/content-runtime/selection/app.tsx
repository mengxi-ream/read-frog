import { useAtomValue } from "jotai"
import { useEffect } from "react"
import { SaveToNotebaseDialogHost } from "@/components/custom-action/save-to-notebase-dialog-host"
import { ToastProvider } from "@/components/ui/base-ui/toast"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import {
  SELECTION_CONTENT_OVERLAY_LAYERS,
  SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE,
} from "@/utils/constants/selection-overlay-layers"
import { useCornerToastLayer, useCornerToastSurface } from "@/utils/content-runtime/corner-toasts"
import { CLEAR_OF_IN_PAGE_PANEL } from "@/utils/in-page-panel"
import { AnnotationModePill } from "./annotation/mode-pill"
import { AnnotationProvider } from "./annotation/provider"
import { BuiltInAiPromptDialog } from "./built-in-ai-prompt-dialog"
import { DifficultWords } from "./difficult-words"
import { useInputTranslation } from "./input-translation"
import { useSaveWords } from "./save-words/use-save-words"
import { SelectionToolbar } from "./selection-toolbar"
import { SelectionCustomActionProvider } from "./selection-toolbar/custom-action-button/provider"
import { SelectionSpeechProvider } from "./selection-toolbar/speak-button"
import { SelectionTranslationProvider } from "./selection-toolbar/translate-button/provider"
import { useContextMenuReadAloud } from "./use-context-menu-read-aloud"

export default function App({
  uiContainer,
  portalContainer,
}: {
  uiContainer: HTMLElement
  // The wrapper ThemeProvider puts `.dark` on. A toast portalled to the shadow
  // root itself would sit beside it and keep the light tokens in dark mode.
  portalContainer: HTMLElement
}) {
  useInputTranslation()
  useContextMenuReadAloud()
  useSaveWords()
  const opacity = useAtomValue(configFieldsAtomMap.selectionToolbar).opacity / 100

  useEffect(() => {
    uiContainer.style.setProperty("--rf-selection-opacity", String(opacity))

    return () => {
      uiContainer.style.removeProperty("--rf-selection-opacity")
    }
  }, [opacity, uiContainer])

  // The content runtime's one corner-toast surface. Its parts share one module
  // instance, so one `toastManager`, and each ToastProvider would render every
  // toast: page translation, the floating button and subtitles raise theirs
  // here too. This UI runs in the top frame with every part and in each iframe
  // that gets the toolbar; in a frame without it, the subtitles render the
  // corner toasts. A click on a toast in its overlay root keeps the toolbar open.
  useCornerToastSurface()
  // At the top there: the layer can have a menu that comes up from the bottom.
  const layer = useCornerToastLayer()

  return (
    <ToastProvider
      position={layer ? "top-center" : "bottom-right"}
      portalProps={{ container: layer ?? portalContainer }}
      viewportProps={{
        // A phone's toast can be as wide as the window: it stands above the toolbar and annotation bar.
        className: `${SELECTION_CONTENT_OVERLAY_LAYERS.selectionOverlay} touch:data-[position*=bottom]:bottom-18`,
        // In the window's bottom right corner, left of the side panel in the page while it is open.
        style: {
          marginRight: CLEAR_OF_IN_PAGE_PANEL,
          width: `calc(100% - var(--toast-inset) * 2 - ${CLEAR_OF_IN_PAGE_PANEL})`,
        },
        ...{ [SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE]: "" },
      }}
    >
      <SelectionTranslationProvider>
        <SelectionCustomActionProvider>
          <SelectionSpeechProvider>
            <AnnotationProvider>
              <SelectionToolbar />
              <AnnotationModePill />
              <DifficultWords />
              <BuiltInAiPromptDialog />
              <SaveToNotebaseDialogHost />
            </AnnotationProvider>
          </SelectionSpeechProvider>
        </SelectionCustomActionProvider>
      </SelectionTranslationProvider>
    </ToastProvider>
  )
}
