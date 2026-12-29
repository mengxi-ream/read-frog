import type { LiveCaptionsLocale } from "@/utils/live-captions/protocol"
import { IconBadgeCc, IconPlayerPlay } from "@tabler/icons-react"
import { useEffect, useState } from "react"
import { browser } from "#imports"
import { Button } from "@/components/ui/base-ui/button"
import { toastManager } from "@/components/ui/base-ui/toast"
import { i18n } from "@/utils/i18n"
import { sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { LIVE_CAPTIONS_LOCALES } from "@/utils/live-captions/protocol"

/**
 * Starts and stops live captions on the tab the popup opened over. It lives in
 * the popup because Chrome lets an extension capture a tab only after the
 * reader invoked it there, and opening the popup is that invocation.
 */
export function LiveCaptionsControl() {
  const [tabId, setTabId] = useState<number | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [locale, setLocale] = useState<LiveCaptionsLocale>(LIVE_CAPTIONS_LOCALES[0])
  // Off captures and keeps the socket open without sending audio to the recognizer,
  // for measuring capture and the connection on their own.
  const [transcribe, setTranscribe] = useState(true)

  useEffect(() => {
    void (async () => {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
      const captures = await sendLiveCaptionsMessage("liveCaptionsStats")
      setTabId(tab?.id ?? null)
      setCapturing(captures.some((capture) => capture.tabId === tab?.id))
    })()
  }, [])

  if (tabId === null) return null

  const toggle = async () => {
    if (capturing) {
      await sendLiveCaptionsMessage("liveCaptionsStop", { tabId })
      setCapturing(false)
      return
    }
    const result = await sendLiveCaptionsMessage("liveCaptionsStart", { tabId, locale, transcribe })
    if (!result.ok) toastManager.add({ type: "error", title: result.error })
    setCapturing(result.ok)
  }

  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <select
        aria-label={i18n.t("popup.liveCaptions.language")}
        className="h-8 rounded-md border bg-background px-2 text-sm"
        value={locale}
        disabled={capturing}
        onChange={(event) => setLocale(event.target.value as LiveCaptionsLocale)}
      >
        {LIVE_CAPTIONS_LOCALES.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-1 text-sm whitespace-nowrap">
        <input
          type="checkbox"
          checked={transcribe}
          disabled={capturing}
          onChange={(event) => setTranscribe(event.target.checked)}
        />
        {i18n.t("popup.liveCaptions.transcribe")}
      </label>
      <Button
        variant={capturing ? "default" : "outline"}
        className="min-w-0 flex-1"
        onClick={() => void toggle()}
      >
        <IconBadgeCc />
        {i18n.t(capturing ? "popup.liveCaptions.stop" : "popup.liveCaptions.start")}
      </Button>
      {import.meta.env.DEV && (
        <>
          <Button
            variant="outline"
            className="min-w-0 whitespace-nowrap"
            title={i18n.t("popup.liveCaptions.simulateOld")}
            onClick={() =>
              void sendLiveCaptionsMessage(
                "liveCaptionsSimulate",
                { mode: "commitThenTranslate" },
                tabId,
              )
            }
          >
            <IconPlayerPlay />
            {i18n.t("popup.liveCaptions.simulateOldLabel")}
          </Button>
          <Button
            variant="outline"
            className="min-w-0 whitespace-nowrap"
            title={i18n.t("popup.liveCaptions.simulateNew")}
            onClick={() =>
              void sendLiveCaptionsMessage(
                "liveCaptionsSimulate",
                { mode: "twoLayer", variant: "throttled" },
                tabId,
              )
            }
          >
            <IconPlayerPlay />
            {i18n.t("popup.liveCaptions.simulateNewLabel")}
          </Button>
          <Button
            variant="outline"
            className="min-w-0 whitespace-nowrap"
            title={i18n.t("popup.liveCaptions.simulateNoThrottle")}
            onClick={() =>
              void sendLiveCaptionsMessage(
                "liveCaptionsSimulate",
                { mode: "twoLayer", variant: "noThrottle" },
                tabId,
              )
            }
          >
            <IconPlayerPlay />
            {i18n.t("popup.liveCaptions.simulateNoThrottleLabel")}
          </Button>
          <Button
            variant="outline"
            className="min-w-0 whitespace-nowrap"
            title={i18n.t("popup.liveCaptions.simulateWaitSentence")}
            onClick={() =>
              void sendLiveCaptionsMessage(
                "liveCaptionsSimulate",
                { mode: "twoLayer", variant: "waitSentence" },
                tabId,
              )
            }
          >
            <IconPlayerPlay />
            {i18n.t("popup.liveCaptions.simulateWaitSentenceLabel")}
          </Button>
          <Button
            variant="outline"
            className="min-w-0 whitespace-nowrap"
            title={i18n.t("popup.liveCaptions.simulateAzure")}
            onClick={() =>
              void sendLiveCaptionsMessage("liveCaptionsSimulate", { mode: "azureBuiltin" }, tabId)
            }
          >
            <IconPlayerPlay />
            {i18n.t("popup.liveCaptions.simulateAzureLabel")}
          </Button>
          <Button
            variant="outline"
            className="min-w-0 whitespace-nowrap"
            title={i18n.t("popup.liveCaptions.simulatePunct")}
            onClick={() =>
              void sendLiveCaptionsMessage(
                "liveCaptionsSimulate",
                { mode: "twoLayer", variant: "waitSentence", fixture: "truetext" },
                tabId,
              )
            }
          >
            <IconPlayerPlay />
            {i18n.t("popup.liveCaptions.simulatePunctLabel")}
          </Button>
        </>
      )}
    </div>
  )
}
