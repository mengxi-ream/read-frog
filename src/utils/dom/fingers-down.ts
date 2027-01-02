/**
 * Counts the fingers on the screen. `touches` can't be trusted for it: once a page has been zoomed
 * in with two fingers and scrolled, Edge for Android has one of the two in it that lifted long ago,
 * until two come down again. It sends no pointer events for a finger meanwhile.
 *
 * To be given every `touchstart`, `touchend` and `touchcancel`. Returns how many are down after it.
 */
export function createFingersDown(): (event: TouchEvent) => number {
  const down = new Set<number>()
  return ({ type, touches, changedTouches }) => {
    // One whose end was not heard of, as its element was gone.
    const listed = new Set(Array.from(touches, ({ identifier }) => identifier))
    for (const identifier of down) if (!listed.has(identifier)) down.delete(identifier)
    for (const { identifier } of changedTouches) {
      if (type === "touchstart") down.add(identifier)
      else down.delete(identifier)
    }
    return down.size
  }
}
