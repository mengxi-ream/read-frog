import type { PlatformConfig } from "@/entrypoints/subtitles.content/platforms"
import {
  COURSERA_ACTIVE_PLAYER_SELECTOR,
  COURSERA_ACTIVE_VIDEO_SELECTOR,
  COURSERA_CONTROL_BAR_SELECTOR,
  COURSERA_CONTROLS_VISIBLE_ATTRIBUTE,
  DEFAULT_CONTROLS_HEIGHT,
} from "@/utils/constants/subtitles"
import { getCourseraVideoItemId, getCourseraVideoItemIdFromUrl } from "@/utils/subtitles/video-id"

export function getCourseraConfig(): PlatformConfig {
  return {
    platform: "coursera",
    selectors: {
      video: COURSERA_ACTIVE_VIDEO_SELECTOR,
      playerContainer: COURSERA_ACTIVE_PLAYER_SELECTOR,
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
    // A lab's id also numbers its videos in the order this tab met them.
    getDownloadVideoId: () => getCourseraVideoItemIdFromUrl(window.location.href),
  }
}
