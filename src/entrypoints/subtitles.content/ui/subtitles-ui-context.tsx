import type { SubtitlesProvidersAdapter } from "@/entrypoints/subtitles.content/adapter/subtitles-providers-adapter"
import type { ControlsConfig, PhonePlayerConfig } from "@/entrypoints/subtitles.content/platforms"
import type { Config } from "@/types/config/config"
import type { SubtitlesPlatform } from "@/types/config/subtitles"
import { QueryClientProvider } from "@tanstack/react-query"
import { Provider as JotaiProvider } from "jotai"
import { createContext, use, useMemo } from "react"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { queryClient } from "@/utils/tanstack-query"
import { subtitlesStore } from "../atoms"

interface SubtitlesUIContextValue {
  platform: SubtitlesPlatform
  toggleSubtitles: (enabled: boolean) => void
  requestAiSubtitles: () => Promise<void>
  isLiveContent: () => Promise<boolean>
  isPrivateVideo: () => Promise<boolean>
  canOfferAiSubtitles: () => Promise<boolean>
  supportsAiSubtitles: boolean
  supportsSidebar: boolean
  generateVideoSummary: (config: Config, videoId?: string | null) => Promise<string | null>
  hasSubtitlesAvailable: () => Promise<boolean>
  ensureSourceTrackPublished: () => Promise<void>
  seekTo: (seconds: number) => void
  getVideoElement: () => HTMLVideoElement | null
  getVideoPageUrl: () => string | null
  downloadSourceSubtitles: () => Promise<void>
  downloadTranslatedSubtitles: () => Promise<void>
  controlsConfig?: ControlsConfig
  embedded?: boolean
  openBelow?: boolean
  containerShrinkRatio?: (container: HTMLElement) => number | null
  phonePlayer?: PhonePlayerConfig
}

export const SubtitlesUIContext = createContext<SubtitlesUIContextValue | null>(null)

export function useSubtitlesUI() {
  const ui = use(SubtitlesUIContext)
  if (!ui) {
    throw new Error("useSubtitlesUI must be used within SubtitlesUIContext")
  }
  return ui
}

export function SubtitlesProviders({
  adapter,
  children,
  openBelow,
}: {
  adapter: SubtitlesProvidersAdapter
  children: React.ReactNode
  openBelow?: boolean
}) {
  const contextValue = useMemo(
    () => ({
      platform: adapter.platform,
      toggleSubtitles: adapter.toggleSubtitlesManually,
      requestAiSubtitles: adapter.requestAiSubtitles,
      isLiveContent: adapter.isLiveContent,
      isPrivateVideo: adapter.isPrivateVideo,
      canOfferAiSubtitles: adapter.canOfferAiSubtitles,
      supportsAiSubtitles: adapter.supportsAiSubtitles,
      supportsSidebar: adapter.supportsSidebar,
      generateVideoSummary: adapter.generateVideoSummary,
      hasSubtitlesAvailable: adapter.hasSubtitlesAvailable,
      ensureSourceTrackPublished: adapter.ensureSourceTrackPublished,
      seekTo: adapter.seekTo,
      getVideoElement: adapter.getVideoElement,
      getVideoPageUrl: adapter.getVideoPageUrl,
      downloadSourceSubtitles: adapter.downloadSourceSubtitles,
      downloadTranslatedSubtitles: adapter.downloadTranslatedSubtitles,
      controlsConfig: adapter.getControlsConfig(),
      embedded: adapter.embedded,
      openBelow,
      containerShrinkRatio: adapter.containerShrinkRatio,
      phonePlayer: adapter.phonePlayer,
    }),
    [adapter, openBelow],
  )

  return (
    <JotaiProvider store={subtitlesStore}>
      <QueryClientProvider client={queryClient}>
        <SubtitlesUIContext value={contextValue}>
          <TooltipProvider>{children}</TooltipProvider>
        </SubtitlesUIContext>
      </QueryClientProvider>
    </JotaiProvider>
  )
}
