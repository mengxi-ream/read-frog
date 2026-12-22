// @vitest-environment jsdom
import type { LanguageTag } from "@read-frog/definitions"
import type { MangaPageResult } from "@/utils/manga/protocol"
import { afterEach, describe, expect, it, vi } from "vitest"
import { drawMangaPageBand, prepareMangaPage } from "../render"

const RESULT: MangaPageResult = {
  width: 800,
  height: 1200,
  patches: [
    { x: 90, y: 90, width: 220, height: 80, mediaType: "image/webp", data: "AAAA", blockIds: [0] },
  ],
  blocks: [
    {
      id: 0,
      box: [100, 100, 300, 160],
      angle: 0,
      vertical: false,
      lineCount: 1,
      bubble: null,
      textColor: "black",
      outline: true,
      text: "مرحبا!",
    },
  ],
}

/** A canvas's context on a page whose own text goes `direction`, as the page's canvases inherit it. */
function contextOn(direction: CanvasDirection) {
  const saved: CanvasDirection[] = []
  const lettering: CanvasDirection[] = []
  const context = {
    direction,
    canvas: { width: 800, height: 1200 },
    save: () => saved.push(context.direction),
    restore: () => {
      context.direction = saved.pop()!
    },
    fillText: () => lettering.push(context.direction),
    strokeText: () => lettering.push(context.direction),
    measureText: (text: string) => ({ width: text.length * 10 }),
    clearRect: () => {},
    scale: () => {},
    translate: () => {},
    drawImage: () => {},
  }
  return { context: context as unknown as CanvasRenderingContext2D, lettering }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

// A line's last mark lands at its start otherwise.
describe("the direction lettering is set in", () => {
  it.each<[LanguageTag, CanvasDirection, CanvasDirection]>([
    ["ar", "ltr", "rtl"],
    ["he", "ltr", "rtl"],
    ["en", "rtl", "ltr"],
  ])("is %s's, on a page that goes %s", async (language, page, direction) => {
    const { context, lettering } = contextOn(page)
    vi.stubGlobal("createImageBitmap", async () => ({ close: () => {} }))
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext = () => context
      },
    )
    drawMangaPageBand(context, await prepareMangaPage(RESULT, language), 1, 1, 0, 1200)
    expect(lettering.length).toBeGreaterThan(0)
    expect(new Set(lettering)).toEqual(new Set([direction]))
  })
})
