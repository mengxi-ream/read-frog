// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import { RootStyles } from "../root-styles"

/** Firefox before 153 shows a content script this property and throws as it is set. */
function shadowRootOf(setSheets: (sheets: CSSStyleSheet[]) => void): ShadowRoot {
  const host = document.body.appendChild(document.createElement("div"))
  const root = host.attachShadow({ mode: "open" })
  let sheets: CSSStyleSheet[] = []
  Object.defineProperty(root, "adoptedStyleSheets", {
    get: () => sheets,
    set: (next: CSSStyleSheet[]) => {
      setSheets(next)
      sheets = next
    },
  })
  return root
}

describe("RootStyles", () => {
  it("adds one <style> where a content script can't adopt a sheet", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const root = shadowRootOf(() => {
      throw new Error("Accessing from Xray wrapper is not supported.")
    })
    const styles = new RootStyles(() => "p { color: red }")

    styles.addTo(root)
    styles.addTo(root)
    expect([...root.querySelectorAll("style")].map((style) => style.textContent)).toEqual([
      "p { color: red }",
    ])

    // A page that rewrites the root takes the element with it.
    root.replaceChildren()
    styles.addTo(root)
    expect(root.querySelectorAll("style")).toHaveLength(1)

    styles.removeFrom(root)
    expect(root.querySelectorAll("style")).toHaveLength(0)
  })

  it("leaves the page's own sheets as they are", () => {
    const root = shadowRootOf(() => {})
    const ofThePage = new CSSStyleSheet()
    root.adoptedStyleSheets = [ofThePage]
    const styles = new RootStyles(() => "p { color: red }")

    styles.addTo(root)
    styles.addTo(root)
    expect(root.adoptedStyleSheets).toHaveLength(2)

    styles.removeFrom(root)
    expect(root.adoptedStyleSheets).toEqual([ofThePage])
  })
})
