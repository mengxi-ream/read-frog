import { i18n } from "@/utils/i18n"
import { READER_SPEAKER } from "@/utils/live-captions/caption-words"

/** Told apart by people who see colours differently, and light enough for dark numbers on them. */
const MARK_COLORS = ["#7cc4ff", "#ffc861", "#8fe3a1", "#ff9db0", "#cdb2ff", "#7fe3dc"]

/** Numbers start from 1. */
function getMarkColor(speaker: string): string {
  if (speaker === READER_SPEAKER) return "#fff"
  return MARK_COLORS[(Math.max(1, Number.parseInt(speaker, 10) || 1) - 1) % MARK_COLORS.length]!
}

/** What one person says without a break: a mark with their number, or that it is the reader,, and the words beside it. */
export function createSpeakerTurn(speaker: string | undefined) {
  const node = document.createElement("div")
  node.className = "rf-lc-turn"
  const words = document.createElement("div")
  words.className = "rf-lc-turn-words"
  let mark: HTMLElement | undefined
  if (speaker !== undefined) {
    mark = document.createElement("span")
    mark.className = "rf-lc-speaker"
    mark.textContent = speaker === READER_SPEAKER ? i18n.t("liveCaptions.microphone.me") : speaker
    if (speaker === READER_SPEAKER && mark.textContent.length > 1) mark.dataset.long = ""
    mark.style.backgroundColor = getMarkColor(speaker)
    node.append(mark)
  }
  node.append(words)

  return {
    speaker,
    node,
    words,
    /** Keeps the mark on the first line that is seen, however long the turn gets. */
    keepMarkInSight(hiddenLines: number, lineHeight: number, host: HTMLElement) {
      if (!mark || !lineHeight) return
      const top = node.getBoundingClientRect().top - host.getBoundingClientRect().top
      const firstLine = Math.round(top / lineHeight)
      const lines = Math.round(node.offsetHeight / lineHeight)
      const passed = Math.min(Math.max(0, hiddenLines - firstLine), lines - 1)
      mark.style.transform = passed ? `translateY(${passed * lineHeight}px)` : ""
    },
  }
}
