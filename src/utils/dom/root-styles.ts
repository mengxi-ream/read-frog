import type { StyleRoot } from "./constructable-stylesheets"
import {
  getRootDocument,
  isDocumentRoot,
  supportsConstructableStyleSheets,
} from "./constructable-stylesheets"

/**
 * Styles of ours in the page's document, or in a shadow root there, where the document's stop.
 * As an adopted sheet, which adds nothing to the page's DOM, though the page can take it off; as a
 * <style> where a content script can't add one, in Firefox before 153.
 */
export class RootStyles {
  private sheet: CSSStyleSheet | null = null
  private readonly elements = new WeakMap<StyleRoot, HTMLStyleElement>()

  constructor(private readonly buildCss: () => string) {}

  addTo(root: StyleRoot): void {
    if (supportsConstructableStyleSheets(root)) this.adopt(root)
    else this.insert(root)
  }

  private adopt(root: StyleRoot): void {
    if (!this.sheet) {
      this.sheet = new CSSStyleSheet()
      this.sheet.replaceSync(this.buildCss())
    }
    if (!root.adoptedStyleSheets.includes(this.sheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, this.sheet]
    }
  }

  private insert(root: StyleRoot): void {
    let element = this.elements.get(root)
    if (!element) {
      element = getRootDocument(root).createElement("style")
      element.textContent = this.buildCss()
      this.elements.set(root, element)
    }
    if (element.isConnected) return
    const parent = isDocumentRoot(root) ? (root.head ?? root.documentElement) : root
    parent.append(element)
  }

  removeFrom(root: StyleRoot): void {
    if (this.sheet && supportsConstructableStyleSheets(root)) {
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => sheet !== this.sheet)
    }
    this.elements.get(root)?.remove()
    this.elements.delete(root)
  }
}
