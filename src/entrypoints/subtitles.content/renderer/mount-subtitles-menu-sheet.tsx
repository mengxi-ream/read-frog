import type { SubtitlesProvidersAdapter } from "../adapter/subtitles-providers-adapter"
import { useAtomValue } from "jotai"
import { use, useState } from "react"
import themeCSS from "@/assets/styles/theme.css?inline"
import { AnchoredToastProvider } from "@/components/ui/base-ui/toast"
import { useIsFullscreen } from "@/hooks/use-is-fullscreen"
import { SUBTITLES_MENU_SHEET_HOST_ID } from "@/utils/constants/subtitles"
import { useCornerToastsInLayer } from "@/utils/content-runtime/corner-toasts"
import {
  createReactShadowHost,
  removeReactShadowHost,
  ShadowWrapperContext,
} from "@/utils/react-shadow-host/create-shadow-host"
import { subtitlesAnchoredToastManager } from "@/utils/subtitles/toast"
import { subtitlesSettingsPanelOpenAtom, subtitlesStore } from "../atoms"
import { SubtitlesSettingsPanel } from "../ui/subtitles-settings-panel"
import { SubtitlesProviders } from "../ui/subtitles-ui-context"
import { followFullscreen } from "./follow-fullscreen"
import { isolatePlayerEvents } from "./isolate-player-events"

// Over the page, so that its layers stack among themselves and the page's stay below.
const HOST_STYLE = `
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
`

function MenuToasts() {
  const container = use(ShadowWrapperContext)
  // An element of its own: React empties `container` when this UI is unmounted with the menu open,
  // and the selection UI, which renders the toasts, would crash as it takes them back.
  const [cornerToasts, setCornerToasts] = useState<HTMLElement | null>(null)
  const isMenuOpen = useAtomValue(subtitlesSettingsPanelOpenAtom)
  const isFullscreen = useIsFullscreen()
  // The open menu covers the page's corner, and full screen leaves it out.
  useCornerToastsInLayer(isMenuOpen || isFullscreen ? cornerToasts : null)

  // Here rather than in the player: the menu is over the player, and over a toast shown in it.
  return (
    <>
      <div ref={setCornerToasts} />
      <AnchoredToastProvider
        toastManager={subtitlesAnchoredToastManager}
        portalProps={{ container }}
      />
    </>
  )
}

/** The menu of a phone player: it comes up from the bottom of the screen, not in the player. */
export function mountSubtitlesMenuSheet(adapter: SubtitlesProvidersAdapter): () => void {
  // Left by a dead instance of this script, e.g. after Firefox injects into open tabs on update.
  const staleHost = document.getElementById(SUBTITLES_MENU_SHEET_HOST_ID)
  if (staleHost) removeReactShadowHost(staleHost)

  const shadowHost = createReactShadowHost(
    <SubtitlesProviders adapter={adapter}>
      <SubtitlesSettingsPanel />
      <MenuToasts />
    </SubtitlesProviders>,
    { position: "block", inheritStyles: false, cssContent: [themeCSS] },
  )
  shadowHost.id = SUBTITLES_MENU_SHEET_HOST_ID
  shadowHost.style.cssText = HOST_STYLE
  isolatePlayerEvents(shadowHost)
  const stopFollowing = followFullscreen(shadowHost)
  // The floating button has the highest z-index too: of the two, the one later in the page is over
  // the other.
  const stopRaising = subtitlesStore.sub(subtitlesSettingsPanelOpenAtom, () => {
    const parent = shadowHost.parentElement
    if (
      subtitlesStore.get(subtitlesSettingsPanelOpenAtom) &&
      parent?.lastElementChild !== shadowHost
    )
      parent?.append(shadowHost)
  })

  return () => {
    stopRaising()
    stopFollowing()
    removeReactShadowHost(shadowHost)
  }
}
