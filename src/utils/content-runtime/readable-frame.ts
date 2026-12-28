// Part of the loader, which goes into every iframe of a translated page, so
// this file must stay free of imports.

const LETTER = /\p{L}/u
const TEXTLESS_TAGS = new Set(["HEAD", "SCRIPT", "STYLE", "NOSCRIPT"])
const CHECK_INTERVAL_MS = 250

function hasText(doc: Document): boolean {
  const walker = doc.createTreeWalker(doc, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) =>
    TEXTLESS_TAGS.has(node.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  )
  while (walker.nextNode()) {
    const node = walker.currentNode
    // The observer below can't see into a shadow tree, so one counts as text.
    if ((node as Element).shadowRoot || LETTER.test(node.nodeValue ?? "")) return true
  }
  return false
}

function isReadable(frame: Window): boolean {
  // The size comes last: reading it makes the browser lay out the page around the frame.
  return hasText(frame.document) && frame.innerWidth > 1 && frame.innerHeight > 1
}

/**
 * Resolves once the frame has text and a size to show it in. For most of the
 * hundreds of iframes on a news page that is never: they are trackers, at 0x0
 * or 1x1, and ads made of pictures.
 */
export function whenFrameIsReadable(frame: Window): Promise<void> {
  if (isReadable(frame)) return Promise.resolve()

  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      // On every change, as document.open() removes the window's listeners.
      frame.addEventListener("resize", check)
      timer ??= setTimeout(() => {
        timer = undefined
        if (!isReadable(frame)) return
        observer.disconnect()
        frame.removeEventListener("resize", check)
        resolve()
      }, CHECK_INTERVAL_MS)
    }
    const observer = new MutationObserver(check)
    observer.observe(frame.document, { childList: true, characterData: true, subtree: true })
    check()
  })
}
