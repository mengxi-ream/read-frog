import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"

/** Whether an event is on one of our own windows or buttons over the page. */
export function isInOverlayHost(event: Event): boolean {
  return event
    .composedPath()
    .some((node) => node instanceof Element && node.hasAttribute(OVERLAY_HOST_ATTRIBUTE))
}
