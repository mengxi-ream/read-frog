import type { PlatformConfig } from "."

/**
 * Whether a video without subtitles may be offered AI ones. Not a live stream
 * or a private video, which AI can't take. A failed check hides no offer: for
 * those two the click asks again and says why.
 */
export async function canMakeAiSubtitles({
  isLiveContent,
  isPrivateVideo,
  canOfferAiSubtitles,
}: Pick<
  PlatformConfig,
  "isLiveContent" | "isPrivateVideo" | "canOfferAiSubtitles"
>): Promise<boolean> {
  const [live, privateVideo, offerable] = await Promise.all([
    isLiveContent?.().catch(() => false),
    isPrivateVideo?.().catch(() => false),
    canOfferAiSubtitles?.().catch(() => true),
  ])
  return !live && !privateVideo && offerable !== false
}
