import type { VideoRead } from "@/utils/chat/read-transcript"
import { defineUnlistedScript } from "#imports"
import { initI18n } from "@/utils/i18n"
import { setupContentScriptLogging } from "@/utils/logging/setup"
import { readVideo } from "./read-video"

/**
 * Reads the captions of the video in the frame it is injected into, for
 * Chat's `read_transcript` tool: the background runs it with
 * `scripting.executeScript` in the frame that plays the video, and gets what
 * it returns. Injected on demand, as the page reader is: a page whose video
 * nobody asks about is never touched.
 */
export default defineUnlistedScript(async (): Promise<VideoRead> => {
  setupContentScriptLogging()
  // Why a load failed goes to the model, in English, whatever the interface language.
  await initI18n("en")
  return await readVideo()
})
