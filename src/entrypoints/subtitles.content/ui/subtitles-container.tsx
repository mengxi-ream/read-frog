import { useAtomValue } from "jotai"
import { use } from "react"
import { AnchoredToastProvider } from "@/components/ui/base-ui/toast"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import {
  setAiSubtitlesPlayerToastAnchor,
  subtitlesAnchoredToastManager,
} from "@/utils/subtitles/toast"
import { subtitlesDisplayAtom, subtitlesShowContentAtom, subtitlesShowStateAtom } from "../atoms"
import { WordLookupCard } from "../learning/word-lookup-card"
import { NoSubtitlesPrompt } from "./no-subtitles-prompt"
import { StateMessage } from "./state-message"
import { SubtitlesSettingsPanel } from "./subtitles-settings-panel"
import { isMenuInControls } from "./subtitles-settings-panel/menu-placement"
import { useSubtitlesUI } from "./subtitles-ui-context"
import { SubtitlesView } from "./subtitles-view"
import { useAiSubtitlesWaitMessage } from "./use-ai-subtitles-wait-message"
import { useSubtitlesCustomCSS } from "./use-subtitles-custom-css"

export function SubtitlesContainer() {
  const { stateData, isVisible } = useAtomValue(subtitlesDisplayAtom)
  const showState = useAtomValue(subtitlesShowStateAtom)
  const showContent = useAtomValue(subtitlesShowContentAtom)
  const { embedded, phonePlayer } = useSubtitlesUI()
  const menuInControls = isMenuInControls(embedded)
  const aiWaitMessage = useAiSubtitlesWaitMessage(showState === "loading")
  // Portals into this host rather than the docked toast host, which hangs off
  // document.body: this one lives inside the player, so an anchored toast can
  // reach its trigger and survives the player going fullscreen.
  const shadowWrapper = use(ShadowWrapperContext)

  useSubtitlesCustomCSS()

  return (
    <div className="pointer-events-none absolute inset-0 overflow-visible">
      <div className="absolute inset-0 z-10 overflow-visible">
        {isVisible && (
          <>
            <SubtitlesView showContent={showContent} />
            {showState === "error" && stateData?.offersAiSubtitles ? (
              <NoSubtitlesPrompt />
            ) : (
              <StateMessage
                state={showState}
                message={aiWaitMessage ?? stateData?.message}
                requestId={stateData?.requestId}
                letsTapsThrough={!!phonePlayer}
              />
            )}
          </>
        )}
      </div>

      {!menuInControls && !phonePlayer && (
        <div className="absolute inset-0 z-40 overflow-visible">
          <SubtitlesSettingsPanel />
        </div>
      )}

      {!menuInControls && (
        <div
          ref={setAiSubtitlesPlayerToastAnchor}
          aria-hidden
          className="absolute inset-x-4 bottom-18 h-px"
        />
      )}

      <WordLookupCard />
      {/* A phone player's are with its menu, which would cover them here. */}
      {!phonePlayer && (
        <AnchoredToastProvider
          toastManager={subtitlesAnchoredToastManager}
          portalProps={{ container: shadowWrapper }}
        />
      )}
    </div>
  )
}
