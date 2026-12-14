import {
  COURSERA_ACTIVE_PLAYER_ATTRIBUTE,
  COURSERA_PLAYER_SELECTOR,
} from "@/utils/constants/subtitles"

/**
 * Marks the player subtitles follow: the one playing, keeping the marked one while it plays,
 * else the marked one, else the first that holds a video. With no video, the first player.
 */
export function markActiveCourseraPlayer(): void {
  const players = [...document.querySelectorAll<HTMLElement>(COURSERA_PLAYER_SELECTOR)]
  const withVideo = players.filter((player) => player.querySelector("video"))
  const playing = withVideo.filter((player) => player.querySelector("video")?.paused === false)
  const marked = withVideo.find((player) => player.hasAttribute(COURSERA_ACTIVE_PLAYER_ATTRIBUTE))
  const active =
    playing.find((player) => player === marked) ??
    playing[0] ??
    marked ??
    withVideo[0] ??
    players[0]

  for (const player of players) {
    player.toggleAttribute(COURSERA_ACTIVE_PLAYER_ATTRIBUTE, player === active)
  }
}
