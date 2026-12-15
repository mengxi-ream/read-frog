import type { ContentScriptContext } from "#imports"
import { CourseraSubtitlesFetcher } from "@/utils/subtitles/fetchers"
import { markActiveCourseraPlayer } from "@/utils/subtitles/video-id"
import { getCourseraConfig } from "./platforms/coursera/config"
import {
  mountCourseraTranslateButton,
  removeCourseraTranslateButton,
} from "./platforms/coursera/translate-button"
import { pollPlayerSubtitles } from "./poll-player-subtitles"
import { UniversalVideoAdapter } from "./universal-adapter"

export function initCourseraSubtitles(ctx: ContentScriptContext) {
  if (window.location.hostname !== "www.coursera.org") {
    return
  }

  const config = getCourseraConfig()
  const adapter = new UniversalVideoAdapter({
    config,
    fetchers: { native: () => new CourseraSubtitlesFetcher() },
  })
  pollPlayerSubtitles(ctx, {
    adapter,
    config,
    selectPlayer: markActiveCourseraPlayer,
    onStay: () => mountCourseraTranslateButton(adapter),
    onLeave: removeCourseraTranslateButton,
  })
}
