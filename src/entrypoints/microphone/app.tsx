import { IconMicrophone } from "@tabler/icons-react"
import { useEffect, useState } from "react"
import { browser } from "#imports"
import { Button } from "@/components/ui/base-ui/button"
import { i18n } from "@/utils/i18n"
import { sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { isMicrophoneWanted, openMicrophone } from "@/utils/live-captions/microphone"

/** Turns it on, has captions that run begin again with it, and goes back to them. */
async function turnOn() {
  const stream = await openMicrophone()
  for (const track of stream.getTracks()) track.stop()
  await isMicrophoneWanted.setValue(true)
  const running = await sendLiveCaptionsMessage("liveCaptionsState").catch(() => null)
  if (running && running.phase !== "stopping") {
    await sendLiveCaptionsMessage("liveCaptionsStart", { tabId: running.tabId }).catch(() => {})
  }
  const tab = await browser.tabs.getCurrent()
  if (tab?.id !== undefined) await browser.tabs.remove(tab.id)
}

/** Asks for the microphone, which the browser does only on a page of ours that is seen. */
export default function App() {
  const [isRefused, setIsRefused] = useState(false)
  const ask = () => void turnOn().catch(() => setIsRefused(true))
  useEffect(ask, [])

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <IconMicrophone className="size-10 text-primary" />
      <h1 className="text-xl font-semibold text-balance">
        {i18n.t("liveCaptions.microphone.listen")}
      </h1>
      <p role="status" className="text-sm text-pretty text-muted-foreground">
        {i18n.t(isRefused ? "liveCaptions.microphone.refused" : "liveCaptions.microphone.allow")}
      </p>
      {isRefused && (
        <Button
          onClick={() => {
            setIsRefused(false)
            ask()
          }}
        >
          {i18n.t("liveCaptions.microphone.tryAgain")}
        </Button>
      )}
    </main>
  )
}
