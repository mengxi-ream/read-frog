import type { StyleRoot } from "@/utils/dom/constructable-stylesheets"
import { RootStyles } from "@/utils/dom/root-styles"

/**
 * Paints a range of the page's text with no element of ours around it. Nothing is painted where the
 * browser has no highlight API.
 */
export class PageHighlight {
  private readonly styles: RootStyles
  private readonly roots = new Set<StyleRoot>()

  constructor(
    /** Shared by the whole page: prefixed with ours, and another for each that paints. */
    private readonly name: string,
    backgroundColor: string,
  ) {
    this.styles = new RootStyles(
      () => `::highlight(${name}) { background-color: ${backgroundColor}; }`,
    )
  }

  paint(range: Range): void {
    if (typeof Highlight === "undefined") return
    const root = range.startContainer.getRootNode()
    if (root instanceof Document || root instanceof ShadowRoot) {
      this.styles.addTo(root)
      this.roots.add(root)
    }
    CSS.highlights.set(this.name, new Highlight(range))
  }

  clear(): void {
    if (typeof Highlight === "undefined") return
    CSS.highlights.delete(this.name)
    for (const root of this.roots) this.styles.removeFrom(root)
    this.roots.clear()
  }
}
