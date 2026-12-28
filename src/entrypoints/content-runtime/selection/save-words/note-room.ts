import { createLimiter } from "@/utils/limiter"
import { orpcClient } from "@/utils/orpc/client"

// How many more notes the reader's plan takes, so that no word is looked up, and paid for, that
// has no room then. Asked of the server each time: notes come and go elsewhere too, and the limit
// itself may go up.

/** Notes a word in hand is going to take. The server may count one of them already. */
let held = 0
let waiting: Array<() => void> = []
const oneAtATime = createLimiter(1)

/** Holds room for up to `wanted` notes, and says for how many. Each is given back when it is done. */
export async function holdNoteRoom(wanted: number): Promise<number> {
  return await oneAtATime(async () => {
    for (;;) {
      const heldBefore = held
      const { unlimitedNotebaseNotes, notebaseNoteLimit, notebaseNoteCount } =
        await orpcClient.billing.status()
      const room = unlimitedNotebaseNotes
        ? wanted
        : Math.min(wanted, notebaseNoteLimit - notebaseNoteCount - heldBefore)
      if (room > 0) {
        held += room
        return room
      }
      if (heldBefore === 0) return 0
      // One of those may fail, or be in the count twice. Asked again once one of them is done,
      // which it may be since.
      if (held === heldBefore) await new Promise<void>((resolve) => waiting.push(resolve))
    }
  })
}

export function giveNoteRoomBack() {
  held -= 1
  const all = waiting
  waiting = []
  for (const resolve of all) resolve()
}
