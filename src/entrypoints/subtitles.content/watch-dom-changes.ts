/** Calls back at most once a frame while the page changes, for controls a site keeps rebuilding. */
export function watchDomChanges(onChanged: () => void): () => void {
  let frame: number | null = null
  const observer = new MutationObserver(() => {
    frame ??= requestAnimationFrame(() => {
      frame = null
      onChanged()
    })
  })
  observer.observe(document.body, { childList: true, subtree: true })
  return () => {
    observer.disconnect()
    // A change just before the stop would call back after it.
    if (frame !== null) cancelAnimationFrame(frame)
  }
}
