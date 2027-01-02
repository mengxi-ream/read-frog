import type { ParagraphGesture } from "@/types/config/translate"
import { storage } from "#imports"
import { PARAGRAPH_GESTURES } from "@/types/config/translate"

// On this phone, outside the config: turned off, the config holds only "none".
const LAST_GESTURE_KEY = "local:lastParagraphGesture" as const

/** The gesture to come back to once it is turned on again. */
export async function readLastParagraphGesture(): Promise<ParagraphGesture> {
  const stored = await storage.getItem(LAST_GESTURE_KEY)
  return PARAGRAPH_GESTURES.find((gesture) => gesture === stored) ?? "twoFingerTap"
}

/** To be called with the gesture there was as it is turned off. */
export async function keepLastParagraphGesture(gesture: ParagraphGesture): Promise<void> {
  if (gesture !== "none") await storage.setItem(LAST_GESTURE_KEY, gesture)
}
