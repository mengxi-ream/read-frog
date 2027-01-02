// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { MANGA_PLACE_HURRY_EVENT } from "@/utils/manga/canvas-protocol"
import { hurryPlacesAfter } from "../empty-places"

// Lezhin has a box for each strip of an episode, and puts the picture in a window before it is seen.
describe("the empty boxes after a page", () => {
  const WIDTH = 720
  let column: HTMLElement
  let told: Element[]
  const hear = (event: Event) => told.push(event.target as Element)

  function sized<T extends Element>(element: T, width: number, height: number): T {
    element.getBoundingClientRect = () => new DOMRect(0, 0, width, height)
    return element
  }

  /** The box of a strip, in a wrapper that only it is in. */
  function boxOf(height = WIDTH, width = WIDTH): HTMLElement {
    const box = sized(document.createElement("div"), width, height)
    box.className = "cut"
    box.dataset.cutIndex = String(column.childElementCount)
    box.style.height = `${height}px`
    box.append(sized(document.createElement("div"), width, height))
    column.append(box)
    return box
  }

  /** The same, with its picture in it by now. */
  function pageOf(height = WIDTH): HTMLImageElement {
    const image = sized(document.createElement("img"), WIDTH, height)
    boxOf(height).firstElementChild!.append(image)
    return image
  }

  beforeEach(() => {
    column = sized(document.createElement("div"), WIDTH, 50_000)
    document.body.replaceChildren(column)
    told = []
    document.addEventListener(MANGA_PLACE_HURRY_EVENT, hear, true)
  })

  afterEach(() => document.removeEventListener(MANGA_PLACE_HURRY_EVENT, hear, true))

  it("are told of, the next ones and no more", () => {
    boxOf()
    const page = pageOf()
    const next = Array.from({ length: 6 }, () => boxOf())
    hurryPlacesAfter(page, 4)
    expect(told).toEqual(next.slice(0, 4))
  })

  it("count as many pages of the allowance as they are long", () => {
    const page = pageOf()
    const next = [boxOf(WIDTH * 4), boxOf(WIDTH), boxOf(WIDTH * 4), boxOf()]
    hurryPlacesAfter(page, 4)
    expect(told).toEqual(next.slice(0, 3))
  })

  it("aren't told of where they have their picture, and count", () => {
    const page = pageOf()
    pageOf()
    const next = Array.from({ length: 6 }, () => boxOf())
    hurryPlacesAfter(page, 4)
    expect(told).toEqual(next.slice(0, 3))
  })

  it("end at one whose size isn't known", () => {
    const page = pageOf()
    const next = boxOf()
    boxOf(0)
    boxOf()
    hurryPlacesAfter(page, 4)
    expect(told).toEqual([next])
  })

  // The site's reader would draw each again, whenever it is told.
  it.each(["canvas", "img"])("are no pages that have no box of their own: %s", (kind) => {
    const pages = Array.from({ length: 4 }, () => sized(document.createElement(kind), WIDTH, WIDTH))
    column.append(...pages)
    hurryPlacesAfter(pages[0] as HTMLCanvasElement | HTMLImageElement, 4)
    expect(told).toEqual([])
  })

  // What a site puts there has the next chapter load as the reader comes near.
  it("end where a site has something else after its pages", () => {
    const page = pageOf()
    const next = boxOf()
    boxOf().className = "next-episode"
    boxOf()
    hurryPlacesAfter(page, 4)
    expect(told).toEqual([next])
  })

  it("are none past the last page", () => {
    pageOf()
    const last = pageOf()
    boxOf().className = "next-episode"
    hurryPlacesAfter(last, 4)
    expect(told).toEqual([])
  })

  it("are none of the boxes that hold many pages, as the chapters of one that goes on have", () => {
    const page = pageOf()
    const nextChapter = column.cloneNode() as HTMLElement
    column.after(sized(nextChapter, WIDTH, 50_000))
    hurryPlacesAfter(page, 4)
    expect(told).toEqual([])
  })
})
