import type { SubtitlesProvidersAdapter } from "../adapter/subtitles-providers-adapter"
import { use } from "react"
import themeCSS from "@/assets/styles/theme.css?inline"
import { AnchoredToastProvider } from "@/components/ui/base-ui/toast"
import { SUBTITLES_MENU_SHEET_HOST_ID } from "@/utils/constants/subtitles"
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
  // Here rather than in the player: the menu is over the player, and over a toast shown in it.
  return (
    <AnchoredToastProvider
      toastManager={subtitlesAnchoredToastManager}
      portalProps={{ container: use(ShadowWrapperContext) }}
    />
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
