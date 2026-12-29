import type { LiveCaptionsSession } from "./session"
import { onLiveCaptionsMessage } from "@/utils/live-captions/messages"

/**
 * Live captions, in the top frame of every page. One frame per tab listens, so a page with
 * embedded players gets one box and each sentence is translated once. The code that shows
 * them loads with the first event.
 */
export function listenForLiveCaptions(): () => void {
  let loading: Promise<LiveCaptionsSession> | undefined
  let stopped = false

  const load = () => {
    loading ??= import("./session")
      .then(({ createLiveCaptionsSession }) => createLiveCaptionsSession())
      .catch((error: unknown) => {
        loading = undefined
        throw error
      })
    return loading
  }

  const stopAnswering = onLiveCaptionsMessage("liveCaptionsCanShow", () => true)
  const stopListening = onLiveCaptionsMessage("liveCaptionsEvent", async ({ data }) => {
    const session = await load()
    if (!stopped) session.handleEvent(data)
  })

  return () => {
    stopped = true
    stopAnswering()
    stopListening()
    void loading?.then((session) => session.destroy()).catch(() => {})
  }
}
