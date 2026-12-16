// @vitest-environment jsdom

import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { ChatMarkdown } from "../chat-markdown"

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))

const TABLE = ["| Line | Since |", "| --- | --- |", "| Paris – Vienne | 2021 |"].join("\n")

/**
 * jsdom lays nothing out: a table's box is 250px wide, and the table as wide
 * as `widthFor` says for the layout its box was given.
 */
function layOut(widthFor: (columnMin: string, edge: string) => number) {
  const box = (el: HTMLElement) => el.parentElement?.style
  const scrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth")
  const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth")
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get(this: HTMLElement) {
      const style = box(this)
      if (!style?.getPropertyValue("--table-edge")) return 0
      return widthFor(
        style.getPropertyValue("--table-column-min"),
        style.getPropertyValue("--table-edge"),
      )
    },
  })
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => 250,
  })
  return () => {
    if (scrollWidth) Object.defineProperty(HTMLElement.prototype, "scrollWidth", scrollWidth)
    if (clientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth)
  }
}

let restore: (() => void) | undefined
afterEach(() => restore?.())

/** The layout the table's box was given. */
function layoutOf() {
  const box = screen.getByRole("table").parentElement!.parentElement!
  return {
    column: box.style.getPropertyValue("--table-column-min"),
    first: box.style.getPropertyValue("--table-first-min"),
    edge: box.style.getPropertyValue("--table-edge"),
  }
}

describe("ChatMarkdown tables", () => {
  it("keep their columns at least 3em, the first 4.5em, when that fits", () => {
    restore = layOut(() => 240)
    render(<ChatMarkdown text={TABLE} />)
    expect(layoutOf()).toEqual({ column: "3em", first: "4.5em", edge: "12px" })
    expect(screen.queryByRole("button", { name: "sidePanel.chat.scrollRight" })).toBeNull()
  })

  it("are laid out as they come when the least widths do not fit, and are still shown whole", () => {
    restore = layOut((column) => (column === "3em" ? 290 : 245))
    render(<ChatMarkdown text={TABLE} />)
    expect(layoutOf()).toEqual({ column: "0px", first: "0px", edge: "8px" })
    expect(screen.queryByRole("button", { name: "sidePanel.chat.scrollRight" })).toBeNull()
  })

  it("scroll, squeezing less, only when even that does not fit", () => {
    restore = layOut((column) => (column === "4.5em" ? 400 : 300))
    render(<ChatMarkdown text={TABLE} />)
    expect(layoutOf()).toEqual({ column: "4.5em", first: "4.5em", edge: "12px" })
    expect(screen.getByRole("button", { name: "sidePanel.chat.scrollRight" })).toBeInTheDocument()
  })

  // A refit while the answer streams would otherwise stop a scroll the › button started.
  it("leave the scroll alone when trying the layouts did not move it", () => {
    restore = layOut((column) => (column === "4.5em" ? 400 : 300))
    let refit = () => {}
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          refit = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    let scrolled = 0
    const writes: number[] = []
    Object.defineProperty(HTMLElement.prototype, "scrollLeft", {
      configurable: true,
      get: () => scrolled,
      set: (value: number) => {
        writes.push(value)
        scrolled = value
      },
    })
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollLeft")
    })

    render(<ChatMarkdown text={TABLE} />)
    scrolled = 120
    refit()
    expect(writes).toEqual([])
    expect(scrolled).toBe(120)
  })

  it("bold text next to CJK punctuation", () => {
    render(<ChatMarkdown text="**revival（复兴）**是一个词。" />)
    expect(screen.getByText("revival（复兴）").tagName).toBe("STRONG")
  })
})

describe("ChatMarkdown while the answer is written", () => {
  /** The tag of the block the writing dot is in, or null when there is none. */
  function dotIn(text: string, writing = true) {
    const { container, unmount } = render(<ChatMarkdown text={text} writing={writing} />)
    const dots = container.querySelectorAll('[data-slot="writing-dot"]')
    const block = dots.length === 1 ? dots[0]!.parentElement!.tagName : dots.length || null
    unmount()
    return block
  }

  it("puts a dot after its last words, in the block they end", () => {
    const { container, unmount } = render(<ChatMarkdown text="Still writ" writing />)
    const dot = container.querySelector('[data-slot="writing-dot"]')
    expect(dot).toHaveAttribute("aria-hidden", "true")
    expect(dot).toHaveClass("rounded-full", "animate-pulse")
    unmount()

    expect(dotIn("First.\n\nStill writ")).toBe("P")
    expect(dotIn("## A heading")).toBe("H2")
    expect(dotIn("> Quoted words")).toBe("P")
    expect(dotIn("- one\n- **two**")).toBe("LI")
    expect(dotIn("- one\n\n- two")).toBe("P")
    expect(dotIn("- one\n  - nested")).toBe("LI")
  })

  it("puts none after a table, a code block or a rule, nor once the answer is written", () => {
    expect(dotIn(`Here:\n\n${TABLE}`)).toBeNull()
    expect(dotIn("Here:\n\n```\nconst frog = 1\n```")).toBeNull()
    expect(dotIn("Here:\n\n---")).toBeNull()
    expect(dotIn("Done.", false)).toBeNull()
  })
})
