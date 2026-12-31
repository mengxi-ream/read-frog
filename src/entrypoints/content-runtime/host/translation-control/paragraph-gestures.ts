import type { Config } from "@/types/config/config"
import type { ParagraphGesture } from "@/types/config/translate"
import type { Point } from "@/types/dom"
import { isFeatureOn } from "@/utils/features"
import { findNearestAncestorBlockNodeAt } from "@/utils/host/dom/find"
import { watchTaps } from "./touch-taps"

/**
 * The paragraph a tap is on. A finger that comes down between two paragraphs is on what holds
 * them both: the innermost block of all the fingers is the one meant.
 */
function findTappedParagraph(points: readonly Point[], config: Config): Element | null {
  const blocks = points
    .map((point) => findNearestAncestorBlockNodeAt(point, config))
    .filter((block): block is NonNullable<typeof block> => !!block?.textContent?.trim())
  const [first, ...rest] = blocks
  if (!first) return null
  return rest.reduce<Element>(
    (innermost, block) => (innermost.contains(block) ? block : innermost),
    first,
  )
}

/** Translates one paragraph, or takes its translation off, with a gesture on it: phones only. */
export function registerParagraphGestures({
  getConfig,
  onTrigger,
}: {
  getConfig: () => Promise<Config | null>
  onTrigger: (block: Element, config: Config) => void
}): () => void {
  // Whether a second tap is ours has to be known as it ends, before the browser acts on it: too
  // early to read the config then. It changes in another tab, so it is read on every return.
  let latest: ParagraphGesture = "none"
  const refresh = async () => {
    latest = (await getConfig())?.pageTranslation.gestures.paragraph ?? "none"
  }
  const refreshOnReturn = () => {
    if (document.visibilityState === "visible") void refresh()
  }
  void refresh()
  document.addEventListener("visibilitychange", refreshOnReturn)

  const trigger = async (points: readonly Point[], gesture: ParagraphGesture) => {
    const config = await getConfig()
    if (
      !config ||
      !isFeatureOn(config, "pageTranslation") ||
      config.pageTranslation.gestures.paragraph !== gesture
    ) {
      return
    }
    const block = findTappedParagraph(points, config)
    if (block) onTrigger(block, config)
  }

  const stopWatching = watchTaps({
    onTap: (fingers) => {
      if (fingers.length === 2) void trigger(fingers, "twoFingerTap")
    },
    takesDoubleTap: () => latest === "doubleTap",
    onDoubleTap: (point) => void trigger([point], "doubleTap"),
  })

  return () => {
    document.removeEventListener("visibilitychange", refreshOnReturn)
    stopWatching()
  }
}
