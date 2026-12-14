import type { PlatformConfig } from "@/entrypoints/subtitles.content/platforms"
import {
  COURSERA_CONTROL_BAR_SELECTOR,
  COURSERA_CONTROLS_VISIBLE_ATTRIBUTE,
  COURSERA_PLAYER_SELECTOR,
  DEFAULT_CONTROLS_HEIGHT,
} from "@/utils/constants/subtitles"
import { getCourseraVideoItemId } from "@/utils/subtitles/video-id"

export function getCourseraConfig(): PlatformConfig {
  return {
    platform: "coursera",
    selectors: {
      video: `${COURSERA_PLAYER_SELECTOR} video`,
      playerContainer: COURSERA_PLAYER_SELECTOR,
    },
    events: {},
    controls: {
      measureHeight: (container) =>
        container.querySelector(COURSERA_CONTROL_BAR_SELECTOR)?.getBoundingClientRect().height ??
        DEFAULT_CONTROLS_HEIGHT,
      checkVisibility: (container) =>
        !!container.closest(`[${COURSERA_CONTROLS_VISIBLE_ATTRIBUTE}]`),
      // The time display rewrites the subtree every second.
      observe: { attributes: true, attributeFilter: [COURSERA_CONTROLS_VISIBLE_ATTRIBUTE] },
    },
    getVideoId: getCourseraVideoItemId,
  }
}
