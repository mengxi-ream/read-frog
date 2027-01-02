import { Provider as JotaiProvider } from "jotai"
import themeCSS from "@/assets/styles/theme.css?inline"
import { subtitlesStore } from "@/entrypoints/subtitles.content/atoms"
import { isolatePlayerEvents } from "@/entrypoints/subtitles.content/renderer/isolate-player-events"
import { LIVE_CAPTION_LAYER_ID, SUBTITLES_THEME } from "@/utils/constants/subtitles"
import { LocaleBoundary } from "@/utils/i18n/locale-boundary"
import {
  createReactShadowHost,
  removeReactShadowHost,
} from "@/utils/react-shadow-host/create-shadow-host"
import { followCaptionedVideo, isOverVideoAtom } from "./page-frame"
import { PageLiveCaption } from "./page-live-caption"

// Written out in full: the browser gives a popover a border, a background and a centred,
// shrunk box, and the page's own CSS can reach this element. The z-index is for browsers
// without popovers.
const LAYER_STYLE = `
  position: fixed;
  inset: 0 auto auto 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  overflow: visible;
  pointer-events: none;
  z-index: 2147483647;
`

let mounted: { layer: HTMLElement; host: HTMLElement; stopFollowing: () => void } | null = null

function isShown(layer: HTMLElement) {
  return layer.getBoundingClientRect().height > 0
}

/** Puts the layer in `parent`, on top of whatever the browser's top layer holds by now. */
function showIn(layer: HTMLElement, parent: Element) {
  if (layer.parentElement !== parent) parent.append(layer)
  if (typeof layer.showPopover !== "function") return
  if (layer.matches(":popover-open")) layer.hidePopover()
  layer.showPopover()
}

/**
 * Chrome gives nothing outside the fullscreen element a click, so the layer moves into it
 * for the box to stay draggable. A <video>, an <iframe> or an element with a shadow root
 * does not render what is put in it; over those the layer stays in the page, where the top
 * layer still shows it. Only what is shown after an element went fullscreen sits above it.
 */
function place() {
  if (!mounted) return
  const { layer } = mounted
  const page = document.body ?? document.documentElement
  const { fullscreenElement } = document

  if (fullscreenElement && !fullscreenElement.contains(page)) {
    showIn(layer, fullscreenElement)
    if (isShown(layer)) return
  }
  showIn(layer, page)
}

/** Mounts the layer, or puts back one that the page took out while redrawing itself. */
export function mountPageLayer(): void {
  if (mounted) {
    if (!mounted.layer.isConnected) place()
    return
  }
  // Left by a dead instance of this script, e.g. after Firefox injects into open tabs on update.
  document.getElementById(LIVE_CAPTION_LAYER_ID)?.remove()

  // The box is placed within its shadow host's parent, as in a player: here, this element.
  const layer = document.createElement("div")
  layer.id = LIVE_CAPTION_LAYER_ID
  layer.setAttribute("popover", "manual")
  layer.style.cssText = LAYER_STYLE

  const host = createReactShadowHost(
    <JotaiProvider store={subtitlesStore}>
      <LocaleBoundary>
        <PageLiveCaption />
      </LocaleBoundary>
    </JotaiProvider>,
    {
      position: "block",
      inheritStyles: false,
      cssContent: [themeCSS],
      forcedTheme: SUBTITLES_THEME,
    },
  )
  isolatePlayerEvents(host)
  layer.append(host)

  mounted = { layer, host, stopFollowing: () => {} }
  place()
  mounted.stopFollowing = followCaptionedVideo(layer, (isOverVideo) =>
    subtitlesStore.set(isOverVideoAtom, isOverVideo),
  )
  document.addEventListener("fullscreenchange", place)
}

export function unmountPageLayer(): void {
  if (!mounted) return
  document.removeEventListener("fullscreenchange", place)
  mounted.stopFollowing()
  removeReactShadowHost(mounted.host)
  mounted.layer.remove()
  mounted = null
}
