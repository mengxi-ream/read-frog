function getParent(node: Node): Node | null {
  if (node instanceof ShadowRoot) return node.host
  return (node instanceof Element && node.assignedSlot) || node.parentNode
}

/**
 * Whether a finger is on an element, or on what is shown in a slot of it. An event on it doesn't
 * say so: Firefox gives a touch to the nearest thing it takes for a button, from as far as 20
 * pixels off.
 */
export function isUnderFinger(element: Element, x: number, y: number): boolean {
  let hit = document.elementFromPoint(x, y)
  const roots = new Set<ShadowRoot>()
  while (hit?.shadowRoot && !roots.has(hit.shadowRoot)) {
    roots.add(hit.shadowRoot)
    hit = hit.shadowRoot.elementFromPoint(x, y) ?? hit
  }
  for (let node: Node | null = hit; node; node = getParent(node)) {
    if (node === element) return true
  }
  return false
}
