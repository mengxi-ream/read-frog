/**
 * Whether a finger is on an element. An event on it doesn't say so: Firefox gives a touch to the
 * nearest thing it takes for a button, from as far as 20 pixels off.
 */
export function isUnderFinger(element: Element, x: number, y: number): boolean {
  const root = element.getRootNode() as Document | ShadowRoot
  return element.contains(root.elementFromPoint(x, y))
}
