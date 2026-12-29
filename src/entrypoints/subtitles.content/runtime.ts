import type { ContentScriptContext } from "#imports"
import { initBilibiliSubtitles } from "./init-bilibili-subtitles"
import { initCourseraSubtitles } from "./init-coursera-subtitles"
import { initEdxSubtitles } from "./init-edx-subtitles"
import { initNetflixSubtitles } from "./init-netflix-subtitles"
import { initPrimeVideoSubtitles } from "./init-primevideo-subtitles"
import { initUdemySubtitles } from "./init-udemy-subtitles"
import { initXcomSubtitles } from "./init-xcom-subtitles"
import { initYoutubeSubtitles } from "./init-youtube-subtitles"
import { setupLiveCaptions } from "./live-captions"

let hasBootstrappedSubtitlesRuntime = false

export function bootstrapSubtitlesRuntime(ctx: ContentScriptContext) {
  if (hasBootstrappedSubtitlesRuntime) {
    return
  }

  hasBootstrappedSubtitlesRuntime = true
  initYoutubeSubtitles(ctx)
  initXcomSubtitles(ctx)
  initNetflixSubtitles(ctx)
  initBilibiliSubtitles(ctx)
  initUdemySubtitles(ctx)
  initEdxSubtitles(ctx)
  initPrimeVideoSubtitles(ctx)
  setupLiveCaptions()
  initCourseraSubtitles(ctx)
}
