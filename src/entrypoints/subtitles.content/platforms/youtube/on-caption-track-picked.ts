import { CAPTION_TRACK_PICKED_TYPE } from "@/utils/constants/subtitles"

/** Calls back each time the page script says that YouTube's player picked a caption track. */
export function onCaptionTrackPicked(callback: () => void): () => void {
  const handleMessage = (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return
    if (event.data?.type === CAPTION_TRACK_PICKED_TYPE) callback()
  }
  window.addEventListener("message", handleMessage)
  return () => window.removeEventListener("message", handleMessage)
}
