/**
 * Fullscreen renders only the fullscreen element's subtree, so the host has to
 * follow it in and out; anywhere else it lives on <body>, where the host page's
 * SPA re-renders cannot detach it.
 */
export function followFullscreen(shadowHost: HTMLElement): () => void {
  const reparent = () => {
    const parent = document.fullscreenElement ?? document.body
    if (shadowHost.parentElement !== parent) parent.appendChild(shadowHost)
  }
  reparent()
  document.addEventListener("fullscreenchange", reparent)
  return () => document.removeEventListener("fullscreenchange", reparent)
}
