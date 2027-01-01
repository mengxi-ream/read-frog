import { NOTRANSLATE_CLASS, OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { CONTAINED_EVENTS, styleShadowRoot } from "../manga/overlay"
import { isInTopLayer } from "../manga/page-geometry"

const HOST_TAG = "read-frog-picture-ui"
/** A lightbox zooms on these, and keeps what is in it from scrolling. */
const SCROLLING_EVENTS = ["wheel", "touchmove"] as const
/** A dialog may close without an event, or be drawn anew with other things in it. */
const LOOK_AGAIN_MS = 250

/** What dialogs, cards, lists and hints are drawn in where the side UI can't be seen or clicked. */
export interface Surface {
  /** What the browser shows above the page, such as a site's modal dialog. */
  holder: Element
  root: HTMLElement
  remove: () => void
}

export function createSurface(holder: Element, onHolderGone: () => void): Surface {
  const host = document.createElement(HOST_TAG)
  host.classList.add(NOTRANSLATE_CLASS)
  host.setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
  host.setAttribute("data-fixed", "")
  for (const type of [...CONTAINED_EVENTS, ...SCROLLING_EVENTS]) {
    host.addEventListener(type, (event) => event.stopPropagation())
  }
  const shadow = host.attachShadow({ mode: "closed" })
  styleShadowRoot(shadow)
  const root = document.createElement("div")
  root.className = `${NOTRANSLATE_CLASS} pointer-events-auto text-base antialiased font-sans text-foreground`
  shadow.append(root)
  const show = () => {
    holder.append(host)
    if (!("popover" in host)) return
    // Above what it is in, which may be moved by a transform, or cut off what it holds.
    host.popover = "manual"
    host.showPopover()
  }
  show()
  const timer = setInterval(() => {
    if (!isInTopLayer(holder)) onHolderGone()
    else if (!host.isConnected) show()
  }, LOOK_AGAIN_MS)
  return {
    holder,
    root,
    remove: () => {
      clearInterval(timer)
      host.remove()
    },
  }
}
