import type { LiveCaptionStatus } from "../atoms"
import { IconLoader2 } from "@tabler/icons-react"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"

function statusText(status: LiveCaptionStatus) {
  if (status === "connecting") return i18n.t("popup.liveCaptions.status.connecting")
  if (status === "reconnecting") return i18n.t("popup.liveCaptions.status.reconnecting")
  return i18n.t("subtitles.state.listening")
}

/** What captions are doing while there are no new words to show it. */
export function LiveCaptionStatusPill({ status }: { status: LiveCaptionStatus }) {
  return (
    <div
      role="status"
      className="flex max-w-[86%] items-center gap-[0.5em] rounded-[0.5em] bg-black/90 px-[0.75em] py-[0.4em] text-[max(0.72em,12px)] leading-snug text-white"
    >
      {status === "connecting" ? (
        <IconLoader2 className="size-[1.1em] shrink-0 animate-spin motion-reduce:animate-none" />
      ) : (
        <span
          aria-hidden
          className={cn(
            "size-[0.5em] shrink-0 rounded-full",
            status === "reconnecting" ? "bg-warning" : "bg-success",
          )}
        />
      )}
      {statusText(status)}
    </div>
  )
}
