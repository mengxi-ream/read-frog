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
  cached: false,
}

/** The context of a canvas in something whose text goes `direction`, which it inherits. */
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
    font: "",
    measureText: (text: string) => ({
      width: (text.length * Number(/(\d+)px/.exec(context.font)![1])) / 2,
    }),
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

describe("where and how large a page's texts are set", () => {
  async function textsOf(result: MangaPageResult) {
    const { context } = contextOn("ltr")
    vi.stubGlobal("createImageBitmap", async () => ({ close: () => {} }))
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext = () => context
      },
    )
    return (await prepareMangaPage(result, "en")).texts.map(({ layout }) => layout)
  }
  const column = { ...RESULT.blocks[0]!, vertical: true, outline: false }

  it("keeps two texts of one bubble where each of them was", async () => {
    const bubble: [number, number, number, number] = [100, 100, 400, 300]
    const [right, left] = await textsOf({
      ...RESULT,
      patches: [{ ...RESULT.patches[0]!, blockIds: [0, 1] }],
      blocks: [
        { ...column, bubble, id: 0, box: [290, 120, 340, 260], text: "Now" },
        { ...column, bubble, id: 1, box: [150, 140, 200, 280], text: "Then" },
      ],
    })
    expect(right!.centerX).toBeCloseTo(315)
    expect(left!.centerX).toBeCloseTo(175)
  })

  it("hyphenates sooner on a larger page, which is shown smaller", async () => {
    const blocks = [{ ...column, box: [100, 100, 170, 400] as const, text: "Unbelievable" }]
    const lines = async (width: number, height: number) => {
      const result = { ...RESULT, width, height, blocks } as unknown as MangaPageResult
      return (await textsOf(result))[0]!.lines.flat()
    }
    expect(await lines(800, 1200)).toEqual(["Unbelievable"])
    expect(await lines(1600, 2400)).toEqual(["Unbeli-", "evable"])
  })
})
