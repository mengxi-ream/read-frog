import type { LiveCaptionsSession } from "./session"
import { onLiveCaptionsMessage, sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { HAS_LIVE_CAPTIONS } from "@/utils/live-captions/support"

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
  const withSession = async (act: (session: LiveCaptionsSession) => void) => {
    const session = await load()
    if (!stopped) act(session)
  }

  const stopAnswering = onLiveCaptionsMessage("liveCaptionsCanShow", () => true)
  const stopListening = onLiveCaptionsMessage("liveCaptionsEvent", ({ data }) =>
    withSession((session) => session.handleEvent(data)),
  )
  const stopTakingNotices = onLiveCaptionsMessage("liveCaptionsNotice", ({ data }) =>
    withSession((session) => session.showNotice(data.notice)),
  )
  if (HAS_LIVE_CAPTIONS) {
    void sendLiveCaptionsMessage("liveCaptionsTakeNotice")
      .then((notice) => (notice ? withSession((session) => session.showNotice(notice)) : undefined))
      .catch(() => {})
  }

  return () => {
    stopped = true
    stopAnswering()
    stopListening()
    stopTakingNotices()
    void loading?.then((session) => session.destroy()).catch(() => {})
  }
}
