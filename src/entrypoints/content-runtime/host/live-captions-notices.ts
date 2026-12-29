import type { LiveCaptionsNotice } from "@/utils/live-captions/protocol"
import { toastManager } from "@/components/ui/base-ui/toast"
import { i18n } from "@/utils/i18n"
import { onLiveCaptionsMessage, sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { HAS_LIVE_CAPTIONS } from "@/utils/live-captions/support"

const INFO_NOTICES: readonly LiveCaptionsNotice[] = ["replaced", "navigated", "idle"]

function showNotice(notice: LiveCaptionsNotice) {
  toastManager.add({
    id: "live-captions",
    type: INFO_NOTICES.includes(notice) ? "info" : "error",
    title: i18n.t(`liveCaptions.notice.${notice}`),
  })
}

/** Says in the page why live captions stopped or did not start, on any site. */
export function setupLiveCaptionsNotices(): () => void {
  if (!HAS_LIVE_CAPTIONS || window !== window.top) return () => {}
  const unsubscribe = onLiveCaptionsMessage("liveCaptionsNotice", ({ data }) =>
    showNotice(data.notice),
  )
  void sendLiveCaptionsMessage("liveCaptionsTakeNotice")
    .then((notice) => notice && showNotice(notice))
    .catch(() => {})
  return unsubscribe
}
