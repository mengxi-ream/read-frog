import type { ReactNode, RefObject } from "react"
import type { LiveCaptionsMicrophone } from "@/utils/live-captions/protocol"
import { IconMicrophone, IconMicrophoneOff, IconPlayerStopFilled } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useEffect, useRef, useState } from "react"
import { getContainingShadowRoot } from "@/utils/host/dom/node"
import { i18n } from "@/utils/i18n"
import { sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { cn } from "@/utils/styles/utils"
import { liveCaptionAtom } from "../atoms"

/** How long the controls stay once the pointer rests, as a player's own do. */
const HIDE_AFTER_MS = 2_500
/** Over a page, how near the captions the pointer has to come, in px. */
const NEAR_PX = 48

function isInside({ clientX, clientY }: PointerEvent, rect: DOMRect, margin: number) {
  return (
    clientX >= rect.left - margin &&
    clientX <= rect.right + margin &&
    clientY >= rect.top - margin &&
    clientY <= rect.bottom + margin
  )
}

/**
 * Whether the pointer moved lately over the player, or near the captions where they are over a
 * whole page: there, any move of the mouse would bring the controls up. Read from the window,
 * since in a silence nothing here takes the pointer.
 */
function usePointerNearby(ref: RefObject<HTMLElement | null>, inPlayer: boolean) {
  const [nearby, setNearby] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onMove = (event: PointerEvent) => {
      const element = ref.current
      if (!element) return
      const player = getContainingShadowRoot(element)?.host.parentElement
      const area = inPlayer ? player : element.parentElement
      if (!area || !isInside(event, area.getBoundingClientRect(), inPlayer ? 0 : NEAR_PX)) return
      clearTimeout(timer)
      setNearby(true)
      timer = setTimeout(() => setNearby(false), HIDE_AFTER_MS)
    }
    window.addEventListener("pointermove", onMove, { capture: true, passive: true })
    return () => {
      clearTimeout(timer)
      window.removeEventListener("pointermove", onMove, { capture: true })
    }
  }, [ref, inPlayer])
  return nearby
}

const BUTTON_CLASS =
  "flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-white/15 px-2.5 font-medium whitespace-nowrap outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-default disabled:opacity-60 disabled:hover:bg-white/15"

/** A meeting's own mute button does not reach this microphone. */
function MicrophoneButton({ state }: { state: LiveCaptionsMicrophone }) {
  const label = { on: "mute", muted: "unmute", unavailable: "unavailable" } as const
  return (
    <button
      type="button"
      className={BUTTON_CLASS}
      disabled={state === "unavailable"}
      onClick={() =>
        void sendLiveCaptionsMessage("liveCaptionsMuteMicrophone", {
          isMuted: state === "on",
        }).catch(() => {})
      }
    >
      {state === "on" ? (
        <IconMicrophone className="size-3.5" />
      ) : (
        <IconMicrophoneOff className="size-3.5" />
      )}
      {i18n.t(`liveCaptions.microphone.${label[state]}`)}
    </button>
  )
}

/** Over the captions: the handle that moves them, and a way to mute and stop without the popup. */
export function LiveCaptionControls({ handle }: { handle: ReactNode }) {
  const caption = useAtomValue(liveCaptionAtom)
  const ref = useRef<HTMLDivElement>(null)
  const nearby = usePointerNearby(ref, caption?.layer === "player")

  return (
    <div
      ref={ref}
      className={cn(
        "mb-1 flex h-8 items-center gap-1 rounded-lg bg-black/90 p-0.5 text-[13px] text-white transition-opacity duration-200 focus-within:pointer-events-auto focus-within:opacity-100 hover:opacity-100 active:opacity-100",
        nearby ? "pointer-events-auto opacity-100" : "opacity-0",
        caption?.end && "invisible",
      )}
    >
      {handle}
      {caption?.microphone && <MicrophoneButton state={caption.microphone} />}
      <button
        type="button"
        className={BUTTON_CLASS}
        onClick={() => void sendLiveCaptionsMessage("liveCaptionsStop").catch(() => {})}
      >
        <IconPlayerStopFilled className="size-3" />
        {i18n.t("popup.liveCaptions.stop")}
      </button>
    </div>
  )
}
