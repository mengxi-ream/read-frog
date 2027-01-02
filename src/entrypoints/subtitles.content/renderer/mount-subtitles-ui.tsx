import type { SubtitlesProvidersAdapter } from "../adapter/subtitles-providers-adapter"
import type { PlatformConfig } from "@/entrypoints/subtitles.content/platforms"
import ReactDOM from "react-dom/client"
import themeCSS from "@/assets/styles/theme.css?inline"
import { REACT_SHADOW_HOST_CLASS } from "@/utils/constants/dom-labels"
import {
  DEFAULT_SUBTITLES_UI_Z_INDEX,
  READ_FROG_SUBTITLES_UI_HOST_ID,
  SUBTITLES_THEME,
} from "@/utils/constants/subtitles"
import { waitForElement } from "@/utils/dom/wait-for-element"
import { LocaleBoundary } from "@/utils/i18n/locale-boundary"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { ShadowHostBuilder } from "@/utils/react-shadow-host/shadow-host-builder"
import { applyTheme } from "@/utils/theme"
import { noSubtitlesPromptAtom, subtitlesStore } from "../atoms"
import { SubtitlesContainer } from "../ui/subtitles-container"
import { SubtitlesProviders } from "../ui/subtitles-ui-context"
import { isolatePlayerEvents } from "./isolate-player-events"
import { mountSubtitlesToast } from "./mount-subtitles-toast"

interface MountSubtitlesUIOptions {
  adapter: SubtitlesProvidersAdapter
  config: Pick<PlatformConfig, "selectors" | "subtitlesZIndex" | "controls" | "phonePlayer">
  menuBelow?: boolean
}

// Tracked by reference: a detached host can no longer be found by id.
let mountedHost: HTMLElement | null = null

export function unmountSubtitlesUI(): void {
  const host = mountedHost ?? document.getElementById(READ_FROG_SUBTITLES_UI_HOST_ID)
  mountedHost = null
  if (!host) {
    return
  }

  ;(host as any).__reactShadowContainerCleanup?.()
  host.remove()
}

/**
 * Over the layer that takes a phone player's taps, so that a finger reaches the subtitles; lower
 * while the controls it holds are up, since those need the taps then. Not with the "no subtitles"
 * prompt, which has a button: a paused video keeps its controls up.
 */
function stackWithControlsLayer(
  shadowHost: HTMLElement,
  controlsLayer: Element,
  isShowingControls: () => boolean,
): () => void {
  const over = shadowHost.style.zIndex
  const restack = () => {
    const isLower = isShowingControls() && !subtitlesStore.get(noSubtitlesPromptAtom)
    // Upright, each of YouTube's buttons is above 1 and the picture below it, so a word of a paused
    // line can still be tapped. In full screen the buttons are all in one layer, which 1 covers.
    const lower = document.fullscreenElement ? "0" : "1"
    shadowHost.style.zIndex = isLower ? lower : over
  }
  restack()
  const stopWatchingPrompt = subtitlesStore.sub(noSubtitlesPromptAtom, restack)
  // YouTube draws the layer anew as full screen starts and ends, so this sees those too.
  const observer = new MutationObserver(restack)
  observer.observe(controlsLayer, {
    attributes: true,
    attributeFilter: ["class"],
    childList: true,
    subtree: true,
  })
  return () => {
    stopWatchingPrompt()
    observer.disconnect()
  }
}

export async function mountSubtitlesUI({
  adapter,
  config,
  menuBelow,
}: MountSubtitlesUIOptions): Promise<void> {
  const videoContainer = await waitForElement(config.selectors.playerContainer)
  if (!videoContainer) return

  const controlsLayer = config.phonePlayer
    ? document.querySelector(config.phonePlayer.controlsLayer)
    : null
  const parentEl = controlsLayer?.parentElement ?? (videoContainer as HTMLElement)
  const computedStyle = window.getComputedStyle(parentEl)
  if (computedStyle.position === "static") {
    parentEl.style.position = "relative"
  }

  if (mountedHost?.parentElement === parentEl) return
  // A host found only by id was left by a dead instance of this script (Firefox injects
  // into open tabs on update); its React tree no longer runs, so replace it.
  unmountSubtitlesUI()

  const shadowHost = document.createElement("div")
  shadowHost.id = READ_FROG_SUBTITLES_UI_HOST_ID
  shadowHost.classList.add(REACT_SHADOW_HOST_CLASS)
  shadowHost.style.cssText = `
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    pointer-events: none;
    z-index: ${config.subtitlesZIndex ?? DEFAULT_SUBTITLES_UI_Z_INDEX};
    transition: bottom 0.2s ease-out;
    overflow: visible;
  `

  const shadowRoot = shadowHost.attachShadow({ mode: "open" })
  const hostBuilder = new ShadowHostBuilder(shadowRoot, {
    position: "block",
    cssContent: [themeCSS],
    inheritStyles: false,
    style: {
      position: "absolute",
      top: "0",
      left: "0",
      right: "0",
      bottom: "0",
      pointerEvents: "none",
      overflow: "visible",
    },
  })
  const reactContainer = hostBuilder.build()
  applyTheme(reactContainer, SUBTITLES_THEME)

  const reactRoot = ReactDOM.createRoot(reactContainer)
  const cleanupToast = mountSubtitlesToast()
  const stopStacking = controlsLayer
    ? stackWithControlsLayer(
        shadowHost,
        controlsLayer,
        () => config.controls?.checkVisibility(parentEl) ?? false,
      )
    : undefined

  ;(shadowHost as any).__reactShadowContainerCleanup = () => {
    cleanupToast()
    stopStacking?.()
    reactRoot?.unmount()
    hostBuilder.cleanup()
  }

  isolatePlayerEvents(shadowHost)
  mountedHost = shadowHost
  parentEl.insertBefore(shadowHost, controlsLayer)

  const app = (
    <ShadowWrapperContext value={reactContainer}>
      <SubtitlesProviders adapter={adapter} openBelow={menuBelow}>
        <LocaleBoundary>
          <SubtitlesContainer />
        </LocaleBoundary>
      </SubtitlesProviders>
    </ShadowWrapperContext>
  )

  reactRoot.render(app)
}
