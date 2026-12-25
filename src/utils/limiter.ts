/** Runs at most `max` tasks at once; the others wait, and start in the order they came. */
export function createLimiter(max: number) {
  let running = 0
  const waiting: Array<() => void> = []

  return async function limit<T>(task: () => Promise<T>): Promise<T> {
    if (running < max) running += 1
    // Its place is handed over, never free in between, so that no newcomer slips in.
    else await new Promise<void>((resolve) => waiting.push(resolve))
    try {
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running -= 1
    }
  }
}
