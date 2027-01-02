import type { CaptionWord } from "@/utils/live-captions/caption-words"
import { createSpeakerTurn } from "./speaker-turn"

/** Each row is a window this many lines high, whatever is in it, so the box keeps its size. */
const ROW_LINES = 2
/** Lines scrolled out of sight are taken away once there are this many. */
const MAX_HIDDEN_LINES = 12

/**
 * Fills one row's host node with words that stay where they are put, and moves it up by a line
 * when the last line is full. Another speaker starts another line.
 */
export function createRowRoller(host: HTMLElement, rowEl: HTMLElement, isReduced: () => boolean) {
  let shown: { id: number; node: HTMLElement }[] = []
  let turns: ReturnType<typeof createSpeakerTurn>[] = []

  const readLineHeight = () => Number.parseFloat(getComputedStyle(rowEl).lineHeight) || 0
  const roll = (animate: boolean) => {
    const lineHeight = readLineHeight()
    const lines = lineHeight ? Math.round(host.offsetHeight / lineHeight) : 0
    const hiddenLines = Math.max(0, lines - ROW_LINES)
    const transform = hiddenLines ? `translateY(${-hiddenLines * lineHeight}px)` : ""
    const jump = !animate || isReduced()
    if (jump) host.dataset.jump = ""
    host.style.transform = transform
    for (const turn of turns) turn.keepMarkInSight(hiddenLines, lineHeight, host)
    if (jump) {
      host.getBoundingClientRect() // commits the jump before transitions return
      delete host.dataset.jump
    }
    return hiddenLines
  }

  /** Only whole lines: words taken from within one would move all that follow. */
  const dropHiddenLines = () => {
    const lineHeight = readLineHeight()
    const hiddenLines = lineHeight ? Math.round(host.offsetHeight / lineHeight) - ROW_LINES : 0
    if (hiddenLines < MAX_HIDDEN_LINES) return
    const firstSeen = shown.findIndex(
      ({ node }) => node.offsetTop - host.offsetTop >= (hiddenLines - 1) * lineHeight,
    )
    const before = shown[firstSeen - 1]?.node
    if (!before || before.getClientRects().length > 1) return
    for (const { node } of shown.slice(0, firstSeen)) node.remove()
    shown = shown.slice(firstSeen)
    dropEmptyTurns()
    roll(false)
  }

  const dropEmptyTurns = () => {
    turns = turns.filter((turn) => {
      if (turn.words.hasChildNodes()) return true
      turn.node.remove()
      return false
    })
  }

  return {
    sync(words: CaptionWord[]) {
      const [first] = words
      if (!first) {
        host.textContent = ""
        shown = []
        turns = []
        roll(false)
        return
      }
      if (shown.length === 0) host.textContent = ""
      const isStart = shown.length === 0
      dropHiddenLines()

      const ids = new Set(words.map(({ id }) => id))
      const isTakenBack = ({ id }: { id: number }) => id >= first.id && !ids.has(id)
      for (const { node } of shown.filter(isTakenBack)) node.remove()
      shown = shown.filter((word) => !isTakenBack(word))
      dropEmptyTurns()

      const lastId = shown.at(-1)?.id ?? -1
      for (const { id, text, speaker } of words) {
        if (id <= lastId) continue
        const node = document.createElement("span")
        node.className = isReduced() ? "rf-lc-rolled" : "rf-lc-rolled rf-lc-in"
        node.textContent = text
        let turn = turns.at(-1)
        if (!turn || turn.speaker !== speaker) {
          turn = createSpeakerTurn(speaker)
          turns.push(turn)
          host.append(turn.node)
        }
        turn.words.append(node)
        shown.push({ id, node })
      }
      roll(!isStart)
    },
  }
}
