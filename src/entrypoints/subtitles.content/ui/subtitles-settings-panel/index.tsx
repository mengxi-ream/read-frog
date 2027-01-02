import type { SubpageId, ViewId } from "./views"
import { useAtom, useAtomValue } from "jotai"
import { useEffect, useEffectEvent, useRef } from "react"
import { SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import {
  subtitlesSettingsPanelOpenAtom,
  subtitlesSettingsPanelViewAtom,
  subtitlesSourceAtom,
  subtitlesVisibleAtom,
} from "../../atoms"
import { useSubtitlesUI } from "../subtitles-ui-context"
import { PanelShell } from "./panel-shell"
import { SheetShell } from "./sheet-shell"
import { getViewDepth, MainMenu, ROOT_VIEW, SUBPAGES } from "./views"

export function SubtitlesSettingsPanel() {
  const [isOpen, setPanelOpen] = useAtom(subtitlesSettingsPanelOpenAtom)
  const [view, setView] = useAtom(subtitlesSettingsPanelViewAtom)
  const prevViewRef = useRef<ViewId>(ROOT_VIEW)

  const { phonePlayer } = useSubtitlesUI()

  const subpage = view !== ROOT_VIEW ? SUBPAGES[view] : undefined

  const navigateTo = (id: SubpageId) => {
    prevViewRef.current = view
    setView(id)
  }

  const navigateBack = () => {
    prevViewRef.current = view
    setView(subpage?.parent ?? ROOT_VIEW)
  }

  const close = () => {
    setPanelOpen(false)
    // The sheet slides away with the page it shows; the button opens the menu at its root.
    if (phonePlayer) return
    setView(ROOT_VIEW)
    prevViewRef.current = ROOT_VIEW
  }

  // On a phone the menu is over the page, so it goes once it has turned the subtitles on or off:
  // here for AI subtitles, whose request can still be refused, and at the switch for the rest.
  const source = useAtomValue(subtitlesSourceAtom)
  const isVisible = useAtomValue(subtitlesVisibleAtom)
  const showsAiSubtitles = isVisible && source === SUBTITLES_SOURCE.AI
  const closeSheet = useEffectEvent(() => {
    if (phonePlayer) close()
  })
  useEffect(() => {
    if (showsAiSubtitles) closeSheet()
  }, [showsAiSubtitles])

  const Shell = phonePlayer ? SheetShell : PanelShell

  return (
    <Shell
      open={isOpen}
      onClose={close}
      header={subpage ? { title: subpage.title(), onBack: navigateBack } : undefined}
      transition={
        subpage
          ? {
              key: view,
              direction:
                // oxlint-disable-next-line react/refs -- the previous view is what decides the slide direction
                getViewDepth(view) > getViewDepth(prevViewRef.current) ? "forward" : "back",
            }
          : undefined
      }
    >
      {subpage ? (
        <subpage.component onNavigate={navigateTo} />
      ) : (
        <MainMenu onNavigate={navigateTo} onToggled={phonePlayer && close} />
      )}
    </Shell>
  )
}
