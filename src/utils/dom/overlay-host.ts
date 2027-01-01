import { OVERLAY_HOST_ATTRIBUTE, REACT_SHADOW_HOST_CLASS } from "@/utils/constants/dom-labels"
import { closestInPath } from "./closest-in-path"

/** The subtitles and their word card have only the class. */
const OWN_HOST_SELECTOR = `[${OVERLAY_HOST_ATTRIBUTE}], .${REACT_SHADOW_HOST_CLASS}`

/** Which of our own windows or buttons over the page an event is on. */
export function findOverlayHost(event: Event): Element | undefined {
  return closestInPath(event, OWN_HOST_SELECTOR)
}

/** Whether an event is on one of our own windows or buttons over the page. */
export function isInOverlayHost(event: Event): boolean {
  return findOverlayHost(event) !== undefined
}
