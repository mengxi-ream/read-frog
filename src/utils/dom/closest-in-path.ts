/**
 * The nearest of an event's elements that matches, as `closest()` from its target finds, but also
 * across open shadow roots: a web component's link or button can be around text of the page.
 */
export function closestInPath(event: Event, selector: string): Element | undefined {
  return event
    .composedPath()
    .find((node): node is Element => node instanceof Element && node.matches(selector))
}
