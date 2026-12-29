import type { CSSProperties } from "react"
import type { PanelTarget } from "../host/types"
import type { SendSelectionFollowUp } from "@/components/ui/selection-popover/follow-up"
import type {
  SelectionMenuListeners,
  SelectionSurface,
} from "@/entrypoints/content-runtime/selection/selection-surface"
import type { SelectionMenuAction } from "@/utils/context-menu"
import { useAtomValue } from "jotai"
import { useCallback, useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { SaveToNotebaseDialogHost } from "@/components/custom-action/save-to-notebase-dialog-host"
import { SelectionFollowUpSendContext } from "@/components/ui/selection-popover/follow-up"
import { NoAnnotationProvider } from "@/entrypoints/content-runtime/selection/annotation/provider"
import { SelectionSurfaceContext } from "@/entrypoints/content-runtime/selection/selection-surface"
import { SelectionToolbar } from "@/entrypoints/content-runtime/selection/selection-toolbar"
import { SelectionCustomActionProvider } from "@/entrypoints/content-runtime/selection/selection-toolbar/custom-action-button/provider"
import { SelectionSpeechProvider } from "@/entrypoints/content-runtime/selection/selection-toolbar/speak-button"
import { SelectionTranslationProvider } from "@/entrypoints/content-runtime/selection/selection-toolbar/translate-button/provider"
import { useContextMenuReadAloud } from "@/entrypoints/content-runtime/selection/use-context-menu-read-aloud"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE } from "@/utils/constants/selection-overlay-layers"
import { primeGlossaryMatcher } from "@/utils/glossary/active-matcher"
import { sendMessage } from "@/utils/message"
import { getPageNoteOrigin } from "@/utils/note-origin"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { usePanelHost } from "../host/context"
import { useActivePage } from "../host/hooks"
import { panelPageSource } from "./panel-text"

/**
 * The items of the right-click menu picked on a selection in the panel, as its host hands them
 * over: one watch for the panel, which each card's provider and Read aloud listen to.
 */
function usePanelMenu(target: PanelTarget | null): SelectionMenuListeners {
  const host = usePanelHost()
  const [listeners] = useState(() => new Set<(action: SelectionMenuAction) => void>())

  useEffect(() => {
    if (target === null) return undefined
    return host.watchMenuAction(target, (action) => {
      for (const listener of listeners) listener(action)
    })
  }, [host, listeners, target])

  return useMemo(() => {
    const on = (listener: (action: SelectionMenuAction) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
    return {
      translate: (handle) =>
        on((action) => {
          if (action.kind === "translate") handle({ selectionText: action.selectionText })
        }),
      customAction: (handle) =>
        on((action) => {
          if (action.kind === "customAction") {
            handle({ actionId: action.actionId, selectionText: action.selectionText })
          }
        }),
      readAloud: (handle) =>
        on((action) => {
          if (action.kind === "readAloud") handle({ selectionText: action.selectionText })
        }),
    }
  }, [listeners])
}

function MenuReadAloud() {
  useContextMenuReadAloud()
  return null
}

/**
 * The selection toolbar and its cards over the panel's own text, as over a page's: Chat's
 * messages, Translate's results, Review's cards. The toolbar, its keys and the right-click menu
 * open the same cards; a question asked under one goes to Chat here, in a new conversation. A
 * card names the page beside the panel as its page, and a note saved from it links back there.
 *
 * Not in a text box: Translate's has a toolbar of its own, and Chat's holds the user's words.
 * The page's own parts are left out (`SelectionSurface`): annotation, and hiding the toolbar
 * until a reload or on one site.
 *
 * Drawn in a layer of its own at the end of the body, which marks all of it as the toolbar's
 * own: a press in a card or a menu of the toolbar's keeps the selection, as in a page's shadow
 * root.
 */
export function PanelSelection({ target }: { target: PanelTarget | null }) {
  const page = useActivePage(target)
  const menu = usePanelMenu(target)
  const opacity = useAtomValue(configFieldsAtomMap.selectionToolbar).opacity / 100
  const glossaryOn = useAtomValue(configFieldsAtomMap.glossary).enabled
  const targetCode = useAtomValue(configFieldsAtomMap.language).targetCode
  const [layer, setLayer] = useState<HTMLDivElement | null>(null)

  // A card's translation takes the glossary's terms only from a matcher already built, so as not
  // to wait on it: built here as the panel opens, as the content runtime builds a page's.
  useEffect(() => {
    if (glossaryOn) primeGlossaryMatcher(targetCode)
  }, [glossaryOn, targetCode])

  const surface = useMemo<SelectionSurface>(
    () => ({
      kind: "panel",
      pageSource: (session) => panelPageSource(page, session),
      noteOrigin: () => (page ? getPageNoteOrigin({ href: page.url, title: page.title }) : null),
      menu,
    }),
    [menu, page],
  )

  const sendFollowUp = useCallback<SendSelectionFollowUp>(
    (request) =>
      target === null
        ? Promise.resolve({ ok: false })
        : sendMessage("sidePanelChatFollowUp", { request, page, target }),
    [page, target],
  )

  return createPortal(
    <div
      ref={setLayer}
      style={{ "--rf-selection-opacity": String(opacity) } as CSSProperties}
      {...{ [SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE]: "" }}
    >
      {layer && (
        <ShadowWrapperContext value={layer}>
          <SelectionSurfaceContext value={surface}>
            <SelectionFollowUpSendContext value={sendFollowUp}>
              <SelectionTranslationProvider>
                <SelectionCustomActionProvider>
                  <SelectionSpeechProvider>
                    <NoAnnotationProvider>
                      <MenuReadAloud />
                      <SelectionToolbar />
                      {/* The panel's one: Save on Translate's cards opens its dialogs here too. */}
                      <SaveToNotebaseDialogHost />
                    </NoAnnotationProvider>
                  </SelectionSpeechProvider>
                </SelectionCustomActionProvider>
              </SelectionTranslationProvider>
            </SelectionFollowUpSendContext>
          </SelectionSurfaceContext>
        </ShadowWrapperContext>
      )}
    </div>,
    document.body,
  )
}
