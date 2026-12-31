/**
 * Hands a tap on the subtitles to the player under them, which shows its controls on one, and
 * seeks on two. Not `pointer-events: none` on the subtitles: a finger held on them would then
 * reach the player as well, which plays at double speed while it is held.
 */
export function tapPlayerUnder(subtitlesHost: Element, { clientX, clientY }: MouseEvent): void {
  const under = document
    .elementsFromPoint(clientX, clientY)
    .find((element) => element !== subtitlesHost)
  under?.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, clientX, clientY }),
  )
}
