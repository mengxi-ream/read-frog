// Presses come faster than a save answers: a reader goes down a list of words
// pressing Save on each. A queue runs one batch at a time per key (one
// Notebase, one notepad); what is pushed while a batch runs goes together in
// the next, so five presses make two requests, not five. That is what it is
// for: fewer requests, so an app's rate limit (Maimemo's 20 calls per 10 s)
// is met less often. That no two saves write one notepad at once is kept in
// the background (`inNotepadQueue` in connected-apps.ts), not here.

export interface MergeQueue<Item, Result> {
  /** Resolves with the item's own result; rejects when its batch's run does. */
  push: (key: string, item: Item) => Promise<Result>
}

export function createMergeQueue<Item, Result>(options: {
  /** One result per item, in order. A missing one rejects that item. */
  run: (key: string, items: Item[]) => Promise<readonly Result[]>
  /** The most items one batch takes; the rest wait for the next. */
  max?: number
}): MergeQueue<Item, Result> {
  const max = options.max ?? Number.POSITIVE_INFINITY
  interface Waiting {
    item: Item
    resolve: (result: Result) => void
    reject: (error: unknown) => void
  }
  // A key is here while it has a batch running or items waiting.
  const queues = new Map<string, Waiting[]>()

  const drain = async (key: string, waiting: Waiting[]) => {
    // Everything pushed in this turn (a group's "save all") is one batch.
    await Promise.resolve()
    while (waiting.length > 0) {
      const batch = waiting.splice(0, max)
      try {
        const results = await options.run(
          key,
          batch.map((entry) => entry.item),
        )
        batch.forEach((entry, index) => {
          if (index < results.length) entry.resolve(results[index]!)
          else entry.reject(new Error("merge queue: no result for the item"))
        })
      } catch (error) {
        for (const entry of batch) entry.reject(error)
      }
    }
    queues.delete(key)
  }

  return {
    push(key, item) {
      return new Promise<Result>((resolve, reject) => {
        const waiting = queues.get(key)
        if (waiting) {
          waiting.push({ item, resolve, reject })
          return
        }
        const started: Waiting[] = [{ item, resolve, reject }]
        queues.set(key, started)
        void drain(key, started)
      })
    },
  }
}
