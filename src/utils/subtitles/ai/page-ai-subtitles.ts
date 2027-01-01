import type { LoadedAiSubtitles } from "@/utils/subtitles/fetchers/ai"

/** What the subtitles feature has of AI subtitles in this frame. */
export interface PageAiSubtitles {
  /** The video AI subtitles are being made for, as `AiSubtitlesContext` names it. */
  makingFor: string | null
  loaded: LoadedAiSubtitles | null
  /** Whether the loaded ones are what the player shows now. */
  showing: boolean
}

declare global {
  interface Window {
    /**
     * Set while the subtitles feature runs in this frame, with its button in
     * the player. On the content-script window, as the feature and Chat's
     * video reader are separate bundles that share only the extension's
     * isolated world.
     */
    __READ_FROG_AI_SUBTITLES__?: () => PageAiSubtitles
  }
}

/** Null where the subtitles feature does not run. */
export function getPageAiSubtitles(): PageAiSubtitles | null {
  return window.__READ_FROG_AI_SUBTITLES__?.() ?? null
}

/** Returns what takes it back. */
export function publishPageAiSubtitles(read: () => PageAiSubtitles): () => void {
  window.__READ_FROG_AI_SUBTITLES__ = read
  return () => {
    delete window.__READ_FROG_AI_SUBTITLES__
  }
}
