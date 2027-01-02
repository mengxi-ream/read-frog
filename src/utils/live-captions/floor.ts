import type { LiveCaptionsSource } from "./protocol"

/** A speaker quiet for this long lets the other be shown, also in the middle of a sentence. */
const PAUSE_MS = 700
/** The other waits no longer than this. */
const MAX_WAIT_MS = 4_000

interface Said {
  kind: string
  source?: LiveCaptionsSource
}

/**
 * The tab and the reader can talk at the same time, and their words come in turns many times a
 * second. This lets one finish before the other is shown, so that each has lines one can read.
 */
export function createFloor<T extends Said>(say: (event: T) => void) {
  let holder: { source: T["source"]; heardAt: number } | null = null
  /** All from the one who does not have the floor. */
  let waiting: T[] = []
  let waitingSince = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const release = () => {
    clearTimeout(timer)
    holder = null
    const next = waiting
    waiting = []
    for (const event of next) hear(event)
  }

  const releaseWhenDue = () => {
    clearTimeout(timer)
    if (!holder || waiting.length === 0) return
    const dueAt = Math.min(holder.heardAt + PAUSE_MS, waitingSince + MAX_WAIT_MS)
    if (Date.now() >= dueAt) release()
    else timer = setTimeout(release, dueAt - Date.now())
  }

  function hear(event: T) {
    if (holder && holder.source !== event.source) {
      if (waiting.length === 0) waitingSince = Date.now()
      // The next one of the same utterance has all that is in it.
      if (waiting.at(-1)?.kind === "partial") waiting.pop()
      waiting.push(event)
    } else {
      holder = { source: event.source, heardAt: Date.now() }
      say(event)
      if (event.kind === "final") {
        release()
        return
      }
    }
    releaseWhenDue()
  }

  return {
    hear,
    clear() {
      clearTimeout(timer)
      holder = null
      waiting = []
    },
  }
}
