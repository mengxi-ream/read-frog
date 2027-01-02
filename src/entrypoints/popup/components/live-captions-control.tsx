import type { LiveCaptionsNotice, LiveCaptionsState } from "@/utils/live-captions/protocol"
import { IconBadgeCc, IconPlayerStopFilled } from "@tabler/icons-react"
import { useQuery } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { useAccountAudience } from "@/components/user-account-menu/shared"
import { i18n } from "@/utils/i18n"
import { sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { HAS_LIVE_CAPTIONS_MICROPHONE } from "@/utils/live-captions/microphone"
import { getNoticeAction } from "@/utils/live-captions/notice-action"
import { openInNewTab } from "@/utils/navigation"
import { cn } from "@/utils/styles/utils"
import { isIgnoreTabAtom } from "../atoms/ignore"
import { isCurrentSiteBlockedAtom } from "../atoms/site-control"
import { popupHost } from "../host"
import { LiveCaptionsMicrophoneSwitch } from "./live-captions-microphone-switch"

const STATE_POLL_MS = 1_000

interface TabCaptions {
  state: LiveCaptionsState | null
  /** Why they last stopped on this tab. */
  lastNotice: LiveCaptionsNotice | null
}

async function readCaptions(tabId: number): Promise<TabCaptions> {
  const [state, lastNotice] = await Promise.all([
    sendLiveCaptionsMessage("liveCaptionsState").catch(() => null),
    sendLiveCaptionsMessage("liveCaptionsLastNotice", { tabId }).catch(() => null),
  ])
  return { state, lastNotice }
}

function describe(state: LiveCaptionsState, tabId: number): { text: string; dot: string } {
  const status = (key: "otherTab" | "connecting" | "reconnecting" | "silent" | "listening") =>
    i18n.t(`popup.liveCaptions.status.${key}`)
  if (state.tabId !== tabId) return { text: status("otherTab"), dot: "bg-muted-foreground" }
  if (state.phase === "connecting") {
    return { text: status("connecting"), dot: "animate-pulse bg-muted-foreground" }
  }
  if (state.phase === "reconnecting") return { text: status("reconnecting"), dot: "bg-warning" }
  if (state.silent) return { text: status("silent"), dot: "bg-muted-foreground" }
  const text = [status("listening")]
  if (state.remainingSec !== null) {
    const minutes = Math.floor(state.remainingSec / 60)
    text.push(i18n.t("popup.liveCaptions.status.remaining", [minutes]))
  }
  return { text: text.join(" · "), dot: "bg-success" }
}

/** What stands in the way before anything is started. Nothing is said while it isn't known. */
function getAccountNotice(
  audience: ReturnType<typeof useAccountAudience>,
): LiveCaptionsNotice | null {
  if (audience === "guest") return "signed_out"
  return audience === "free" ? "membership_required" : null
}

/**
 * Starts and stops live captions on the tab the popup opened over, and says how they are doing.
 * It lives in the popup because Chrome lets an extension capture a tab only after the reader
 * invoked it there, and opening the popup is that invocation. Their settings are in the options.
 */
export function LiveCaptionsControl() {
  const [tabId, setTabId] = useState<number | null>(null)
  const [captions, setCaptions] = useState<TabCaptions>({ state: null, lastNotice: null })
  const [refusal, setRefusal] = useState<LiveCaptionsNotice | null>(null)
  const audience = useAccountAudience()
  const accountNotice = getAccountNotice(audience)

  const isSiteBlocked = useAtomValue(isCurrentSiteBlockedAtom)
  const isIgnoreTab = useAtomValue(isIgnoreTabAtom)

  useEffect(() => {
    void popupHost()
      .readTab()
      .then((tab) => setTabId(tab?.id ?? null))
  }, [])

  useEffect(() => {
    if (tabId === null) return undefined
    let closed = false
    const read = () =>
      void readCaptions(tabId).then((next) => {
        if (!closed) setCaptions(next)
      })
    read()
    const poll = setInterval(read, STATE_POLL_MS)
    return () => {
      closed = true
      clearInterval(poll)
    }
  }, [tabId])

  const canStart = Boolean(audience) && !accountNotice && !isSiteBlocked && !isIgnoreTab
  useEffect(() => {
    if (tabId === null || !canStart) return
    void sendLiveCaptionsMessage("liveCaptionsWarm", { tabId }).catch(() => {})
  }, [tabId, canStart])

  const session = captions.state?.phase === "stopping" ? null : captions.state
  const captionsThisTab = session?.tabId === tabId
  const notice = captionsThisTab ? null : (accountNotice ?? refusal ?? captions.lastNotice)
  const { data: action = null } = useQuery({
    queryKey: ["liveCaptionsNoticeAction", notice],
    queryFn: () => (notice ? getNoticeAction(notice) : null),
    enabled: notice !== null,
    meta: { suppressToast: true },
  })

  if (tabId === null) return null

  const start = async () => {
    setRefusal(null)
    const result = await sendLiveCaptionsMessage("liveCaptionsStart", { tabId })
    if (!result.ok) setRefusal(result.error)
    setCaptions(await readCaptions(tabId))
  }
  const stop = async () => {
    await sendLiveCaptionsMessage("liveCaptionsStop")
    setCaptions(await readCaptions(tabId))
  }

  const status = session && !notice ? describe(session, tabId) : null
  // Starting again is what the button here does anyway.
  const otherAction = action?.kind === "restart" ? null : action

  return (
    <section aria-label={i18n.t("popup.liveCaptions.title")} className="flex w-full flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-[13px] font-medium">{i18n.t("popup.liveCaptions.title")}</h2>
          {(status ?? notice) && (
            <p
              role="status"
              className="flex items-center gap-1.5 text-xs text-pretty text-muted-foreground"
            >
              {status && (
                <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", status.dot)} />
              )}
              {status?.text ?? (notice && i18n.t(`liveCaptions.notice.${notice}`))}
            </p>
          )}
        </div>
        {captionsThisTab ? (
          <Button variant="outline" onClick={() => void stop()}>
            {session.phase !== "connecting" && <IconPlayerStopFilled className="size-3.5" />}
            {i18n.t(
              session.phase === "connecting"
                ? "popup.liveCaptions.cancel"
                : "popup.liveCaptions.stop",
            )}
          </Button>
        ) : otherAction ? (
          <Button
            variant="outline"
            onClick={() =>
              void (otherAction.kind === "open"
                ? openInNewTab(otherAction.url)
                : popupHost().reloadTab(tabId))
            }
          >
            {otherAction.label}
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={isSiteBlocked || isIgnoreTab}
            onClick={() => void start()}
          >
            <IconBadgeCc />
            {i18n.t(session ? "liveCaptions.action.moveHere" : "popup.liveCaptions.start")}
          </Button>
        )}
      </div>
      {HAS_LIVE_CAPTIONS_MICROPHONE && !accountNotice && (
        <LiveCaptionsMicrophoneSwitch
          isUnavailable={captionsThisTab && session.microphone === "unavailable"}
          // What is running hears it from its start, or not at all.
          onChange={() => (captionsThisTab ? start() : undefined)}
        />
      )}
    </section>
  )
}
