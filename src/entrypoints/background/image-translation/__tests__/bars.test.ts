import type { ImageText } from "@read-frog/api-contract"
import type { ImageTranslationResult } from "@/utils/image-translation/protocol"
import { afterEach, expect, it, vi } from "vitest"
import { withBars } from "../bars"

/** Two lines of 24 px: 20 by 8 squares of 6 to a line. */
const PASSAGE = {
  id: 0,
  cx: 100,
  cy: 50,
  width: 80,
  height: 32,
  angle: 0,
  vertical: false,
  lineCount: 2,
  lineHeight: 24,
  color: "#3a3a3a",
  background: "#ffffff",
  outline: false,
} as ImageText

const close = vi.fn<() => void>()

/** What is found in a passage, where the picture is of the color `paint` gives for each square. */
async function look(
  paint: (column: number, row: number) => number,
  part: Partial<ImageText> = {},
): Promise<ImageTranslationResult> {
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = () => ({
        fillRect: () => {},
        scale: () => {},
        translate: () => {},
        rotate: () => {},
        drawImage: () => {},
        getImageData: (_x: number, _y: number, width: number, height: number) => ({
          width,
          height,
          data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) =>
            paint((at >> 2) % width, Math.floor((at >> 2) / width)),
          ),
        }),
      })
    },
  )
  return withBars(
    { type: "translated", width: 200, height: 100, texts: [{ ...PASSAGE, ...part }], patches: [] },
    async () => ({ close }) as unknown as ImageBitmap,
  )
}

/** The place all the bars of the passage take together, or null. */
function barOf(result: ImageTranslationResult) {
  const bars = (result.type === "translated" && result.texts[0]!.bars) || []
  if (bars.length === 0) return null
  return {
    left: Math.min(...bars.map(({ left }) => left)),
    top: Math.min(...bars.map(({ top }) => top)),
    right: Math.max(...bars.map(({ right }) => right)),
    bottom: Math.max(...bars.map(({ bottom }) => bottom)),
  }
}

afterEach(() => {
  close.mockClear()
  vi.unstubAllGlobals()
})

const inBar = (column: number, row: number) => column < 10 && row < 4

it.each([
  ["a black one under dark letters", 0, 255, {}],
  ["a grey one they hardly show on", 0x78, 255, {}],
  ["a light one under light letters", 0xf2, 0x16, { color: "#d5d7db", background: "#161616" }],
])("finds a bar that hides the letters: %s", async (_name, bar, ground, colors) => {
  const result = await look((column, row) => (inBar(column, row) ? bar : ground), colors)
  expect(barOf(result)).toEqual({ left: -40, top: -16, right: 0, bottom: 0 })
  expect(close).toHaveBeenCalledOnce()
})

it.each([
  ["letters show on", (column: number, row: number) => (inBar(column, row) ? 0xb0 : 255)],
  ["is as thin as a rule along the line", (_column: number, row: number) => (row < 2 ? 0 : 255)],
  ["is as thin as one across it", (column: number) => (column < 2 ? 0 : 255)],
])("takes nothing for a bar that %s", async (_name, paint) => {
  expect(barOf(await look(paint))).toBeNull()
})

it.each([
  ["a single line, whose box is its own", { lineCount: 1 }],
  ["letters with an outline", { outline: true }],
])("doesn't look at %s", async (_name, part) => {
  const result = await look(() => 0, part)
  expect(result).toMatchObject({ texts: [{ ...PASSAGE, ...part }] })
  expect(barOf(result)).toBeNull()
  expect(close).not.toHaveBeenCalled()
})
