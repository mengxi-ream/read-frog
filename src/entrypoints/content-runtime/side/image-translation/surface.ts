import { NOTRANSLATE_CLASS, OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { protectSelectAllShadowRoot } from "@/utils/select-all"
import { isBodyRendered } from "@/utils/shadow-root"
import { CONTAINED_EVENTS, styleShadowRoot } from "../manga/overlay"
import { isInTopLayer } from "../manga/page-geometry"

const HOST_TAG = "read-frog-picture-ui"
/** A lightbox zooms on these, and keeps what is in it from scrolling. */
const SCROLLING_EVENTS = ["wheel", "touchmove"] as const
/** A dialog may close without an event, or be drawn anew with other things in it. */
const LOOK_AGAIN_MS = 250

/**
 * What dialogs, menus, cards, lists and hints are drawn in. Not in the side UI, whose root is open:
 * the page's scripts could read there what a picture says that they have no right to, and click.
 */
export interface Surface {
  /** What the browser shows above the page, such as a site's modal dialog; null for the page. */
  holder: Element | null
  root: HTMLElement
  remove: () => void
}

export function createSurface(holder: Element | null, onHolderGone: () => void): Surface {
  const host = document.createElement(HOST_TAG)
  host.classList.add(NOTRANSLATE_CLASS)
  host.setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
  host.toggleAttribute("data-fixed", holder !== null)
  for (const type of [...CONTAINED_EVENTS, ...SCROLLING_EVENTS]) {
    host.addEventListener(type, (event) => event.stopPropagation())
  }
  const shadow = host.attachShadow({ mode: "closed" })
  styleShadowRoot(shadow)
  const root = document.createElement("div")
  root.className = `${NOTRANSLATE_CLASS} pointer-events-auto text-base antialiased font-sans text-foreground`
  shadow.append(root)
  const findParent = () => holder ?? (isBodyRendered() ? document.body : document.documentElement)
  const show = () => {
    findParent().append(host)
    if (!holder || !("popover" in host)) return
    // Above what it is in, which may be moved by a transform, or cut off what it holds.
    host.popover = "manual"
    host.showPopover()
  }
  show()
  if (!holder) protectSelectAllShadowRoot(host, root)
  const timer = setInterval(() => {
    if (holder && !isInTopLayer(holder)) onHolderGone()
    else if (host.parentNode !== findParent()) show()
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
