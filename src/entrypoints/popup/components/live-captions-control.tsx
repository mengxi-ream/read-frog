import type { LiveCaptionsState } from "@/utils/live-captions/protocol"
import { IconBadgeCc } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { toastManager } from "@/components/ui/base-ui/toast"
import { i18n } from "@/utils/i18n"
import { sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { isIgnoreTabAtom } from "../atoms/ignore"
import { isCurrentSiteBlockedAtom } from "../atoms/site-control"
import { popupHost } from "../host"
import { LiveCaptionsSettings } from "./live-captions-settings"

const STATE_POLL_MS = 1_000

function readState() {
  return sendLiveCaptionsMessage("liveCaptionsState").catch(() => null)
}

function statusText(state: LiveCaptionsState, tabId: number): string {
  if (state.tabId !== tabId) return i18n.t("popup.liveCaptions.status.otherTab")
  if (state.phase === "connecting") return i18n.t("popup.liveCaptions.status.connecting")
  if (state.phase === "reconnecting") return i18n.t("popup.liveCaptions.status.reconnecting")
  return i18n.t(
    state.silent ? "popup.liveCaptions.status.silent" : "popup.liveCaptions.status.listening",
  )
}

/**
 * Starts and stops live captions on the tab the popup opened over. It lives in
 * the popup because Chrome lets an extension capture a tab only after the
 * reader invoked it there, and opening the popup is that invocation.
 */
export function LiveCaptionsControl() {
  const [tabId, setTabId] = useState<number | null>(null)
  const [state, setState] = useState<LiveCaptionsState | null>(null)

  const isSiteBlocked = useAtomValue(isCurrentSiteBlockedAtom)
  const isIgnoreTab = useAtomValue(isIgnoreTabAtom)

  useEffect(() => {
    void popupHost()
      .readTab()
      .then((tab) => setTabId(tab?.id ?? null))
    void readState().then(setState)
    const poll = setInterval(() => void readState().then(setState), STATE_POLL_MS)
    return () => clearInterval(poll)
  }, [])

  if (tabId === null) return null

  const session = state?.phase === "stopping" ? null : state
  const captionsThisTab = session?.tabId === tabId

  const toggle = async () => {
    if (captionsThisTab) {
      await sendLiveCaptionsMessage("liveCaptionsStop")
    } else {
      const result = await sendLiveCaptionsMessage("liveCaptionsStart", { tabId })
      if (!result.ok) {
        toastManager.add({ type: "error", title: i18n.t(`liveCaptions.notice.${result.error}`) })
      }
    }
    setState(await readState())
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <LiveCaptionsSettings />
      <Button
        variant={captionsThisTab ? "default" : "outline"}
        className="w-full"
        disabled={!captionsThisTab && (isSiteBlocked || isIgnoreTab)}
        onClick={() => void toggle()}
      >
        <IconBadgeCc />
        {i18n.t(captionsThisTab ? "popup.liveCaptions.stop" : "popup.liveCaptions.start")}
      </Button>
      {session && (
        <p role="status" className="flex justify-between text-xs text-muted-foreground">
          <span>{statusText(session, tabId)}</span>
          {session.remainingSec !== null && (
            <span>
              {i18n.t("popup.liveCaptions.status.remaining", [
                Math.floor(session.remainingSec / 60),
              ])}
            </span>
          )}
        </p>
      )}
    </div>
  )
}
