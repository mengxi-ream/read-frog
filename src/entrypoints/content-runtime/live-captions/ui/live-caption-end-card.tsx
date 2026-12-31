import type { LiveCaptionEnd } from "../atoms"
import type { LiveCaptionsNoticeAction } from "@/utils/live-captions/notice-action"
import { IconX } from "@tabler/icons-react"
import { i18n } from "@/utils/i18n"
import { sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { sendMessage } from "@/utils/message"

function run(action: LiveCaptionsNoticeAction) {
  if (action.kind === "open") void sendMessage("openPage", { url: action.url })
  else if (action.kind === "reload") window.location.reload()
  else void sendLiveCaptionsMessage("liveCaptionsRestart").catch(() => {})
}

/** Why captions stopped, where the reader was looking, with what can be done about it. */
export function LiveCaptionEndCard({ end: { message, action, dismiss } }: { end: LiveCaptionEnd }) {
  return (
    <div
      role="status"
      className="pointer-events-auto flex max-w-[86%] items-center gap-2 rounded-lg bg-black/85 py-1.5 pr-1.5 pl-3.5 text-sm text-white"
    >
      <span className="min-w-0 text-pretty">{message}</span>
      {action && (
        <button
          type="button"
          className="ml-1 h-7 shrink-0 cursor-pointer rounded-md bg-white/15 px-2.5 text-[13px] font-medium whitespace-nowrap outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white/70"
          onClick={() => {
            dismiss()
            run(action)
          }}
        >
          {action.label}
        </button>
      )}
      <button
        type="button"
        aria-label={i18n.t("liveCaptions.action.dismiss")}
        className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-white/80 outline-none hover:bg-white/15 hover:text-white focus-visible:ring-2 focus-visible:ring-white/70"
        onClick={dismiss}
      >
        <IconX className="size-4" />
      </button>
    </div>
  )
}
