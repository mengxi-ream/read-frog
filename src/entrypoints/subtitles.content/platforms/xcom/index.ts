import type { PlatformConfig } from "@/entrypoints/subtitles.content/platforms"
import { UniversalVideoAdapter } from "../../universal-adapter"
import { aiFetcherFactories } from "../ai-fetcher"
import { NATIVE_SUBTITLES_SOURCES } from "../native-fetchers"

export { isXcomSourceTrack } from "../native-fetchers"

export function createXcomSubtitlesAdapter(config: PlatformConfig) {
  return new UniversalVideoAdapter({
    config,
    fetchers: {
      native: NATIVE_SUBTITLES_SOURCES.xcom.createFetcher,
      ...aiFetcherFactories(config),
    },
  })
}
