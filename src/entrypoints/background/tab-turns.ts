/**
 * Runs each tab's tasks one after another, each once the one before it has settled; other tabs'
 * tasks don't wait. A task that fails doesn't stop the ones after it.
 */
export function createTabTurns() {
  const turns = new Map<number, Promise<unknown>>()
  return function inTurn<T>(tabId: number, task: () => Promise<T>): Promise<T> {
    const result = (turns.get(tabId) ?? Promise.resolve()).then(task)
    const done = result.then(
      () => {},
      () => {},
    )
    turns.set(tabId, done)
    void done.then(() => {
      if (turns.get(tabId) === done) turns.delete(tabId)
    })
    return result
  }
}
