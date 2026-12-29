import { READ_FROG_SUBTITLES_UI_HOST_ID } from "@/utils/constants/subtitles"

/**
 * Whether the page has a player whose subtitles layer the reader could see. A site can keep
 * a hidden player around (YouTube's home page does after a video), and what is fullscreen
 * may be something else on the page.
 */
export function isPlayerLayerVisible(): boolean {
  const layer = document.getElementById(READ_FROG_SUBTITLES_UI_HOST_ID)
  if (!layer) return false

  const { fullscreenElement } = document
  if (fullscreenElement && !fullscreenElement.contains(layer)) return false

  const { width, height } = layer.getBoundingClientRect()
  return width > 0 && height > 0
}
