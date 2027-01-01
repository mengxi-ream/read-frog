import type { ContentScriptContext } from "#imports"
import { SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import { publishPageAiSubtitles } from "@/utils/subtitles/ai/page-ai-subtitles"
import {
  aiSubtitlesLoadedAtom,
  aiSubtitlesWaitAtom,
  subtitlesSourceAtom,
  subtitlesStore,
  subtitlesVisibleAtom,
} from "./atoms"
import { initBilibiliSubtitles } from "./init-bilibili-subtitles"
import { initCourseraSubtitles } from "./init-coursera-subtitles"
import { initEdxSubtitles } from "./init-edx-subtitles"
import { initNetflixSubtitles } from "./init-netflix-subtitles"
import { initPrimeVideoSubtitles } from "./init-primevideo-subtitles"
import { initUdemySubtitles } from "./init-udemy-subtitles"
import { initXcomSubtitles } from "./init-xcom-subtitles"
import { initYoutubeSubtitles } from "./init-youtube-subtitles"

let hasBootstrappedSubtitlesRuntime = false

export function bootstrapSubtitlesRuntime(ctx: ContentScriptContext) {
  if (hasBootstrappedSubtitlesRuntime) {
    return
  }

  hasBootstrappedSubtitlesRuntime = true
  ctx.onInvalidated(
    publishPageAiSubtitles(() => ({
      makingFor: subtitlesStore.get(aiSubtitlesWaitAtom)?.videoId ?? null,
      loaded: subtitlesStore.get(aiSubtitlesLoadedAtom),
      showing:
        subtitlesStore.get(subtitlesVisibleAtom) &&
        subtitlesStore.get(subtitlesSourceAtom) === SUBTITLES_SOURCE.AI,
    })),
  )
  initYoutubeSubtitles(ctx)
  initXcomSubtitles(ctx)
  initNetflixSubtitles(ctx)
  initBilibiliSubtitles(ctx)
  initUdemySubtitles(ctx)
  initEdxSubtitles(ctx)
  initPrimeVideoSubtitles(ctx)
  initCourseraSubtitles(ctx)
}
