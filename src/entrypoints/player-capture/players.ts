import type { PlayerFrameReport } from "@/utils/live-captions/player-port"

/** Firefox's own way into closed shadow roots, for content scripts. */
type FirefoxElement = Element & { openOrClosedShadowRoot?: ShadowRoot | null }

/** Every player in the document, also inside shadow roots. */
export function findPlayers(root: ParentNode = document): HTMLMediaElement[] {
  const players: HTMLMediaElement[] = []
  for (const element of root.querySelectorAll("*")) {
    if (element instanceof HTMLMediaElement) players.push(element)
    const shadow = (element as FirefoxElement).openOrClosedShadowRoot ?? element.shadowRoot
    if (shadow) players.push(...findPlayers(shadow))
  }
  return players
}

export const isPlaying = (player: HTMLMediaElement) => !player.paused && !player.ended
export const isAudible = (player: HTMLMediaElement) =>
  isPlaying(player) && !player.muted && player.volume > 0
const area = (player: HTMLMediaElement) => player.clientWidth * player.clientHeight
const largest = (players: HTMLMediaElement[]) => players.toSorted((a, b) => area(b) - area(a))[0]

/**
 * The players to add to those listened to: all the reader hears, as a call has one per speaker.
 * With nothing to hear, the largest one playing muted: its sound can be read all the same.
 */
export function playersToAdd(
  players: HTMLMediaElement[],
  current: ReadonlySet<HTMLMediaElement>,
): HTMLMediaElement[] {
  const audible = players.filter(isAudible)
  if (audible.length > 0) return audible.filter((player) => !current.has(player))
  if ([...current].some(isPlaying)) return []
  const muted = largest(players.filter(isPlaying))
  return muted && !current.has(muted) ? [muted] : []
}

export function reportPlayers(players: HTMLMediaElement[]): PlayerFrameReport | null {
  if (players.length === 0) return null
  return {
    readiness: players.some(isAudible) ? "audible" : players.some(isPlaying) ? "muted" : "paused",
    area: area(largest(players)!),
  }
}

/** Another site's file without CORS: the browser gives scripts silence for it, and no error. */
export function isUnreadable(player: HTMLMediaElement): boolean {
  if (player.srcObject || player.crossOrigin !== null) return false
  const url = URL.parse(player.currentSrc)
  return !!url && /^https?:$/.test(url.protocol) && url.origin !== location.origin
}
