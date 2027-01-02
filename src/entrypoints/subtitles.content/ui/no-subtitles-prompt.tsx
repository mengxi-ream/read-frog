import type { NoSubtitlesOffer } from "./use-no-subtitles-offer"
import type { ErrorAction } from "@/utils/error-action"
import { IconLoader2, IconSubtitlesAi } from "@tabler/icons-react"
import { useSetAtom } from "jotai"
import { useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { STATE_MESSAGE_CLASS } from "@/utils/constants/subtitles"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"
import { noSubtitlesPromptAtom } from "../atoms"
import { useSubtitlesUI } from "./subtitles-ui-context"
import { useNoSubtitlesOffer } from "./use-no-subtitles-offer"

const OFFER_TEXT_KEY = {
  none: "subtitles.noSubtitlesPrompt.none",
  upgrade: "subtitles.noSubtitlesPrompt.tryAi",
  transcribe: "subtitles.noSubtitlesPrompt.none",
  quotaUsedUp: "subtitles.noSubtitlesPrompt.quotaUsedUp",
} as const satisfies Record<NoSubtitlesOffer["kind"], string>

/** Takes the error message's place on a site where AI can make subtitles. */
export function NoSubtitlesPrompt() {
  const setPrompt = useSetAtom(noSubtitlesPromptAtom)
  const [touched, setTouched] = useState(false)
  const offer = useNoSubtitlesOffer()
  const { phonePlayer } = useSubtitlesUI()
  const text = i18n.t(OFFER_TEXT_KEY[offer.kind])

  return (
    <div
      ref={setPrompt}
      data-touched={touched || undefined}
      onPointerEnter={(event) => setTouched(event.pointerType === "touch")}
      className={cn(
        STATE_MESSAGE_CLASS,
        "pointer-events-auto absolute left-4 flex min-h-10 items-center gap-3 rounded-lg bg-black/60 px-3 py-1.5 text-sm font-medium text-white shadow-[0_4px_16px_rgba(0,0,0,0.35)] backdrop-blur-sm has-[button]:pr-1.5",
        // Over a phone player's controls: clear of its play buttons, and of the fullscreen button
        // at the right.
        phonePlayer ? "bottom-1 max-w-[calc(100%-5.5rem)]" : "bottom-18 max-w-[calc(100%-2rem)]",
      )}
    >
      <span className="truncate" title={text}>
        {text}
      </span>
      {offer.kind === "transcribe" && <TranscribeButton />}
      {(offer.kind === "upgrade" || offer.kind === "quotaUsedUp") && offer.action && (
        <LinkButton action={offer.action} />
      )}
    </div>
  )
}

function LinkButton({ action }: { action: ErrorAction }) {
  return (
    <Button
      type="button"
      variant="accent"
      size="sm"
      // Content scripts cannot use chrome.tabs — route through the background.
      onClick={() => void sendMessage("openPage", { url: action.url, active: true })}
    >
      {action.label}
    </Button>
  )
}

function TranscribeButton() {
  const { requestAiSubtitles } = useSubtitlesUI()
  const [pending, setPending] = useState(false)

  const handleClick = async () => {
    setPending(true)
    try {
      await requestAiSubtitles()
    } finally {
      setPending(false)
    }
  }

  return (
    <Button
      type="button"
      variant="accent"
      size="sm"
      disabled={pending}
      onClick={() => void handleClick()}
    >
      {pending ? <IconLoader2 className="animate-spin" /> : <IconSubtitlesAi />}
      {i18n.t("subtitles.noSubtitlesPrompt.transcribe")}
    </Button>
  )
}
