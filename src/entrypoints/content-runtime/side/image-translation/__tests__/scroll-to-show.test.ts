// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { scrollToShow } from "../scroll-to-show"

const scrolled = vi.fn<(what: string, by: number) => void>()

/** A box of 100 to 700 in the window, with 2000 of content. */
function makeScroll(element: HTMLElement) {
  element.style.overflowY = "auto"
  element.getBoundingClientRect = () => new DOMRect(0, 100, 390, 600)
  Object.defineProperties(element, {
    clientHeight: { value: 600 },
    scrollHeight: { value: 2000, configurable: true },
  })
  element.scrollTo = ((to: ScrollToOptions) =>
    scrolled(element.id, to.top! - element.scrollTop)) as Element["scrollTo"]
}

beforeEach(() => {
  scrolled.mockReset()
  Object.defineProperty(window, "scrollY", { value: 1200, configurable: true })
  window.scrollTo = ((to: ScrollToOptions) =>
    scrolled("window", to.top! - window.scrollY)) as typeof window.scrollTo
})

afterEach(() => {
  document.documentElement.removeAttribute("style")
  document.body.replaceChildren()
  document.body.removeAttribute("style")
  Reflect.deleteProperty(document, "fullscreenElement")
})

// The passage is at 600 to 640, and the list begins at 390.
it.each([
  ["the window", "<img>", ["window", 425]],
  ["the pane it is in", `<div id="pane"><img></div>`, ["pane", 375]],
  [
    "the pane around one that only looks like it",
    `<div id="pane"><div style="overflow: auto"><img></div></div>`,
    ["pane", 375],
  ],
  ["a lightbox that scrolls", `<div id="pane" style="position: fixed"><img></div>`, ["pane", 375]],
  ["nothing for one that doesn't", `<div style="position: fixed"><img></div>`, null],
  ["nothing for a picture in full screen", `<div id="full"><img></div>`, null],
  [
    "the window past a pane it isn't in",
    `<div id="pane"><img style="position: absolute"></div>`,
    ["window", 425],
  ],
])("scrolls %s", (_name, html, expected) => {
  document.body.innerHTML = html
  const pane = document.querySelector<HTMLElement>("#pane")
  if (pane) makeScroll(pane)
  const full = document.querySelector("#full")
  if (full)
    Object.defineProperty(document, "fullscreenElement", { value: full, configurable: true })
  const passage = document.createElement("div")
  passage.getBoundingClientRect = () => new DOMRect(20, 600, 100, 40)
  scrollToShow(document.querySelector("img")!, passage, 390)
  expect(scrolled.mock.calls).toEqual(expected ? [expected] : [])
})

// Its newest is at 0, and what is older at less than that.
it.each([
  ["up, as far as it goes", 0, -900, -500],
  ["down, but no further than its end", -100, 900, 100],
])("scrolls a chat that is laid out from its end %s", (_name, scrolledTo, top, by) => {
  const style = "display: flex; flex-direction: column-reverse"
  document.body.innerHTML = `<div style="position: fixed"><div id="pane" style="${style}"><img></div></div>`
  const pane = document.querySelector<HTMLElement>("#pane")!
  makeScroll(pane)
  Object.defineProperty(pane, "scrollHeight", { value: 1100 })
  pane.scrollTop = scrolledTo
  const passage = document.createElement("div")
  passage.getBoundingClientRect = () => new DOMRect(20, top, 100, 40)
  scrollToShow(document.querySelector("img")!, passage, 390)
  expect(scrolled.mock.calls).toEqual([["pane", by]])
})

it("scrolls a body that doesn't leave that to the window", () => {
  document.body.innerHTML = "<img>"
  makeScroll(document.body)
  document.body.id = "body"
  const passage = document.createElement("div")
  passage.getBoundingClientRect = () => new DOMRect(20, 600, 100, 40)
  scrollToShow(document.querySelector("img")!, passage, 390)
  document.documentElement.style.overflow = "hidden"
  scrollToShow(document.querySelector("img")!, passage, 390)
  expect(scrolled.mock.calls.map(([what]) => what)).toEqual(["window", "body"])
})

it("leaves a page alone that the site holds still", () => {
  document.body.innerHTML = `<div style="position: absolute"><img></div>`
  document.body.style.overflow = "hidden"
  const passage = document.createElement("div")
  passage.getBoundingClientRect = () => new DOMRect(20, 600, 100, 40)
  scrollToShow(document.querySelector("img")!, passage, 390)
  expect(scrolled).not.toHaveBeenCalled()
})
