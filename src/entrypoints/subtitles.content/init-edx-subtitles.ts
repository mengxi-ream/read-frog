import type { ContentScriptContext } from "#imports"
import { getEdxConfig } from "./platforms/edx/config"
import { markActiveEdxVideo } from "./platforms/edx/dom"
import { NATIVE_SUBTITLES_SOURCES } from "./platforms/native-fetchers"
import { pollPlayerSubtitles } from "./poll-player-subtitles"
import { UniversalVideoAdapter } from "./universal-adapter"

export function initEdxSubtitles(ctx: ContentScriptContext) {
  // The course page shows each unit in a frame from this host, which is where the video plays.
  if (window.location.hostname !== "courses.edx.org") {
    return
  }

  const config = getEdxConfig()
  const adapter = new UniversalVideoAdapter({
    config,
    fetchers: { native: NATIVE_SUBTITLES_SOURCES.edx.createFetcher },
  })
  pollPlayerSubtitles(ctx, {
    adapter,
    config,
    selectPlayer: markActiveEdxVideo,
    onStay: () => void adapter.handleSourceTrackChanged(),
  })
}
