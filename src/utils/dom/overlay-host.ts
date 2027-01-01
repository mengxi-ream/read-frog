import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"

/** Which of our own windows or buttons over the page an event is on. */
export function findOverlayHost(event: Event): Element | undefined {
  return event
    .composedPath()
    .find(
      (node): node is Element =>
        node instanceof Element && node.hasAttribute(OVERLAY_HOST_ATTRIBUTE),
    )
}

/** Whether an event is on one of our own windows or buttons over the page. */
export function isInOverlayHost(event: Event): boolean {
  return findOverlayHost(event) !== undefined
}
