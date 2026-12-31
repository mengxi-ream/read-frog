/**
 * Paints a range of the page's text without a change to its DOM. Nothing is painted where the
 * browser has no highlight API.
 */
export class PageHighlight {
  private sheet: CSSStyleSheet | null = null
  private readonly roots = new Set<Document | ShadowRoot>()

  constructor(
    /** Shared by the whole page, so prefixed with ours. */
    private readonly name: string,
    private readonly backgroundColor: string,
  ) {}

  paint(range: Range): void {
    if (typeof Highlight === "undefined") return
    this.ensureStyles(range.startContainer.getRootNode())
    CSS.highlights.set(this.name, new Highlight(range))
  }

  clear(): void {
    if (typeof Highlight === "undefined") return
    CSS.highlights.delete(this.name)
    for (const root of this.roots) {
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => sheet !== this.sheet)
    }
    this.roots.clear()
  }

  /** A document's styles stop at a shadow root, for highlights too. */
  private ensureStyles(root: Node): void {
    if (!(root instanceof Document || root instanceof ShadowRoot) || this.roots.has(root)) return
    if (!this.sheet) {
      this.sheet = new CSSStyleSheet()
      this.sheet.replaceSync(
        `::highlight(${this.name}) { background-color: ${this.backgroundColor}; }`,
      )
    }
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, this.sheet]
    this.roots.add(root)
  }
}
