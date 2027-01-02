import type { ErrorAction } from "@/utils/error-action"
import { ToastPrimitive, toastManager } from "@/components/ui/base-ui/toast"
import { sendMessage } from "@/utils/message"

/**
 * The player's anchored toasts, rendered in a host that goes fullscreen with the
 * player: the one inside it, or that of a phone's menu. The page's own anchored
 * toasts, such as the floating button's, share the content runtime's
 * `anchoredToastManager` and must not show up in here.
 */
export const subtitlesAnchoredToastManager: ReturnType<typeof ToastPrimitive.createToastManager> =
  ToastPrimitive.createToastManager()

/** Stable, so a double-click refreshes one toast instead of stacking two. */
const WALL_TOAST_ID = "read-frog-subtitles-wall"
/**
 * Longer than the shared defaults (5s docked, 3s anchored): this toast is the
 * only place the refusal is explained, and it asks the reader to aim at a
 * button rather than just acknowledge a line of text.
 */
const WALL_TOAST_TIMEOUT_MS = 10_000

let aiRequestAnchor: HTMLElement | null = null
let playerAnchor: HTMLElement | null = null

/**
 * The "Request AI subtitles" control, registered by the panel item that owns
 * it. Only refusals of that request anchor to it — every other subtitles toast
 * stays docked in the page corner, because nothing on screen would explain
 * what a toast pinned to this button had to do with them.
 */
export function setAiSubtitlesToastAnchor(element: HTMLElement | null): void {
  aiRequestAnchor = element
}

/**
 * A spot inside the player for a refusal whose control is gone, as the "no subtitles" prompt's is
 * once loading starts. The page corner is not painted while a site has its player in fullscreen.
 */
export function setAiSubtitlesPlayerToastAnchor(element: HTMLElement | null): void {
  playerAnchor = element
}

function isAnchorVisible(element: HTMLElement | null): boolean {
  if (!element?.isConnected) {
    return false
  }
  const { width, height } = element.getBoundingClientRect()
  return width > 0 && height > 0
}

// The player can be scrolled away by the time a job of minutes fails.
function isOnScreen(element: HTMLElement): boolean {
  const { top, bottom } = element.getBoundingClientRect()
  return bottom > 0 && top < window.innerHeight
}

function usablePlayerAnchor(): HTMLElement | null {
  return playerAnchor && isAnchorVisible(playerAnchor) && isOnScreen(playerAnchor)
    ? playerAnchor
    : null
}

function show(title: string, action: ErrorAction | undefined, anchor: HTMLElement | null) {
  const manager = anchor ? subtitlesAnchoredToastManager : toastManager
  const toastId = manager.add({
    id: WALL_TOAST_ID,
    type: "error",
    title,
    timeout: WALL_TOAST_TIMEOUT_MS,
    // base-ui's positioner reads side/align off this; its defaults (top,
    // center) are what "above the button" means.
    ...(anchor && { positionerProps: { anchor, sideOffset: 8 } }),
    ...(action && {
      actionProps: {
        children: action.label,
        onClick: () => {
          manager.close(toastId)
          // Content scripts cannot use chrome.tabs — route through the background.
          void sendMessage("openPage", { url: action.url, active: true })
        },
      },
    }),
  })
}

/**
 * The one shape every subtitles denial takes: a sentence saying what happened,
 * plus an optional button the user chooses to press. Deliberately never
 * navigates on its own — stealing focus with a new tab in the middle of a
 * video is what this replaces.
 */
export function showSubtitlesErrorToast(title: string, action?: ErrorAction): void {
  show(title, action, null)
}

/**
 * The same toast, raised over the panel's request control while that shows, and
 * otherwise inside the player. Only the AI subtitles request uses it: the docked
 * corner is a long way from the player and easy to miss.
 *
 * Falls back to the docked corner when the player is off screen, or is one that
 * lets nothing over its video be pressed.
 */
export function showAiSubtitlesWallToast(title: string, action?: ErrorAction): void {
  show(title, action, isAnchorVisible(aiRequestAnchor) ? aiRequestAnchor : usablePlayerAnchor())
}

/** The same toast, never over the request control: a phone's menu slides away with it. */
export function showAiSubtitlesPlayerToast(title: string, action?: ErrorAction): void {
  show(title, action, usablePlayerAnchor())
}

/**
 * Same again for callers that own their anchor rather than registering it. The
 * registered anchor is a single slot owned by the AI subtitles button, so a
 * second control sharing it would just overwrite the first.
 */
export function showAnchoredSubtitlesToast(
  title: string,
  anchor: HTMLElement | null,
  action?: ErrorAction,
): void {
  show(title, action, isAnchorVisible(anchor) ? anchor : null)
}
