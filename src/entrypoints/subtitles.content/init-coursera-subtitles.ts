import type { ContentScriptContext } from "#imports"
import { watchCourseraTrackChoices } from "@/utils/subtitles/fetchers"
import { markActiveCourseraPlayer } from "@/utils/subtitles/video-id"
import { getCourseraConfig } from "./platforms/coursera/config"
import {
  mountCourseraTranslateButton,
  removeCourseraTranslateButton,
} from "./platforms/coursera/translate-button"
import { NATIVE_SUBTITLES_SOURCES } from "./platforms/native-fetchers"
import { pollPlayerSubtitles } from "./poll-player-subtitles"
import { UniversalVideoAdapter } from "./universal-adapter"

export function initCourseraSubtitles(ctx: ContentScriptContext) {
  if (window.location.hostname !== "www.coursera.org") {
    return
  }

  ctx.onInvalidated(watchCourseraTrackChoices())
  const config = getCourseraConfig()
  const adapter = new UniversalVideoAdapter({
    config,
    fetchers: { native: NATIVE_SUBTITLES_SOURCES.coursera.createFetcher },
  })
  pollPlayerSubtitles(ctx, {
    adapter,
    config,
    selectPlayer: markActiveCourseraPlayer,
    onStay: () => {
      mountCourseraTranslateButton(adapter)
      void adapter.handleSourceTrackChanged()
    },
    onLeave: removeCourseraTranslateButton,
  })
}
