import type { MangaPageSource } from "@read-frog/api-contract"
import { createHash } from "node:crypto"
import {
  MANGA_MAX_CANVAS_DRAWS,
  MANGA_MAX_CANVAS_SOURCES,
  MANGA_MAX_IMAGE_BYTES,
  MANGA_MAX_PIXELS,
  MANGA_MAX_SIDE_PX,
} from "@read-frog/api-contract"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { base64ToBytes, bytesToBase64 } from "@/utils/base64"
import {
  avifFile,
  gifFile,
  jpegExif,
  jpegFile,
  jpegXmp,
  pngFile,
} from "@/utils/manga/__tests__/image-files"
import { MangaImageFetchError } from "../fetch-image"
import { MangaSkippedPageError, MangaUnreadablePageError, prepareMangaPage } from "../page-source"

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex")
const signal = new AbortController().signal

function asBytes(file: Uint8Array) {
  return { kind: "bytes", base64: bytesToBase64(file) } as const
}

/**
 * What the browser draws a page into that can't go as it is: a JPEG of the size drawn. `alpha` is
 * that of one pixel of every picture; the others are see-through.
 */
function stubCanvas(
  fileSize: (width: number, height: number) => number = () => 500_000,
  alpha = 255,
) {
  const drawn: { width: number; height: number; on: string[] }[] = []
  let files = 0
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn<(blob: Blob) => Promise<unknown>>(async (blob) => {
      const file = files++
      const { readMangaImageInfo } = await import("@/utils/manga/image-info")
      const info = readMangaImageInfo(new Uint8Array(await blob.arrayBuffer()))!
      return { width: info.width, height: info.height, close: () => {}, file }
    }),
  )
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      readonly on: string[] = []
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        const { on } = this
        return {
          fillStyle: "",
          fillRect(...area: number[]) {
            on.push(`${this.fillStyle} ${area.join(",")}`)
          },
          drawImage(picture: { file: number } | { on: string[] }, ...place: number[]) {
            // Another canvas brings what is on it.
            if ("on" in picture) on.push(...picture.on)
            else on.push(`file ${picture.file} ${place.join(",")}`)
          },
          getImageData(_x: number, _y: number, width: number, height: number) {
            const data = new Uint8ClampedArray(width * height * 4)
            data[4 * width + 3] = alpha
            return { data }
          },
        }
      }
      async convertToBlob() {
        drawn.push({ width: this.width, height: this.height, on: this.on })
        const header = jpegFile(this.width, this.height)
        const file = new Uint8Array(Math.max(header.length, fileSize(this.width, this.height)))
        file.set(header)
        return new Blob([file], { type: "image/jpeg" })
      }
    },
  )
  return drawn
}

const svgFile = (text: string) => new TextEncoder().encode(text)

/** The picture a request carries. */
function sentFile(page: MangaPageSource) {
  return base64ToBytes((page as Extract<MangaPageSource, { kind: "image" }>).data)
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("a picture's page", () => {
  // Re-encoded, the same page would have another fingerprint for every reader, and miss the cache.
  it("sends the file as the site served it, and names it by its SHA-256", async () => {
    const file = jpegFile(1200, 1800)
    const prepared = await prepareMangaPage(asBytes(file), signal)

    expect(prepared).toEqual({
      fingerprint: sha256(file),
      page: { kind: "image", data: bytesToBase64(file) },
      pages: 1,
    })
  })

  // Some servers refuse a picture so, with no error: a sign that says no, or a dot.
  it.each([
    ["a sign", pngFile(600, 400)],
    ["a dot", gifFile(1, 1, 1)],
    ["a square", jpegFile(1000, 1000)],
  ])("takes %s in the place of the page's picture for a refusal", async (_, file) => {
    const source = { ...asBytes(file), shown: { width: 1000, height: 1500 } }
    const failure = await prepareMangaPage(source, signal).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(MangaImageFetchError)
    expect(failure).toMatchObject({ refused: true, status: 200 })
  })

  it.each([
    ["in another size", jpegFile(1200, 1800), { width: 801, height: 1200 }],
    [
      "on its side, as its EXIF says",
      jpegFile(1500, 1000, jpegExif(6), jpegXmp()),
      { width: 1000, height: 1500 },
    ],
    ["which tells the size of a tile", avifFile(512, 512), { width: 1000, height: 1500 }],
    ["whose size isn't known", jpegFile(1200, 1800), { width: 0, height: 0 }],
  ])("sends the page's own picture %s", async (_, file, shown) => {
    expect(await prepareMangaPage({ ...asBytes(file), shown }, signal)).toMatchObject({
      fingerprint: sha256(file),
    })
  })

  it("counts a long strip as the pages it is long", async () => {
    const prepared = await prepareMangaPage(asBytes(pngFile(800, 9_000)), signal)
    expect(prepared.pages).toBe(4)
  })

  it.each([
    ["an animated picture", gifFile(640, 960, 2), false],
    ["an icon", pngFile(180, 180), true],
    ["a banner", pngFile(1200, 150), true],
    // Whatever its address: "/image?id=3" says nothing.
    ["a lazy reader's placeholder", svgFile("<svg xmlns='http://www.w3.org/2000/svg'/>"), true],
    [
      "one with all that may come before",
      svgFile(`<?xml version="1.0"?>\n<!-- A --> <!-- B -->\n<!DOCTYPE svg>\n<svg width="8">`),
      true,
    ],
  ])("leaves %s as it is, and says whether a page may be under it", async (_, file, isLayer) => {
    const skipped = await prepareMangaPage(asBytes(file), signal).catch((error: unknown) => error)
    expect(skipped).toBeInstanceOf(MangaSkippedPageError)
    expect(skipped).toMatchObject({ isLayer })
  })

  it("takes a picture with nothing to see in it for a layer, and one with a dot for a page", async () => {
    stubCanvas(undefined, 0)
    await expect(prepareMangaPage(asBytes(pngFile(800, 1200)), signal)).rejects.toMatchObject({
      name: "MangaSkippedPageError",
      isLayer: true,
    })

    stubCanvas(undefined, 1)
    expect(await prepareMangaPage(asBytes(pngFile(800, 1200)), signal)).toMatchObject({ pages: 1 })
  })

  it("decodes no picture whose file is as large as a page's to look", async () => {
    stubCanvas(undefined, 0)
    const file = new Uint8Array(200_000)
    file.set(pngFile(800, 1200))
    expect(await prepareMangaPage(asBytes(file), signal)).toMatchObject({ pages: 1 })
    expect(createImageBitmap).not.toHaveBeenCalled()
  })

  it.each([
    ["a page that says no, with an icon on it", "<!doctype html><title>403</title><svg></svg>"],
    ["nothing but comments", "<!---->".repeat(140)],
  ])("can't send %s", async (_, text) => {
    const file = new TextEncoder().encode(text)
    await expect(prepareMangaPage(asBytes(file), signal)).rejects.toBeInstanceOf(
      MangaUnreadablePageError,
    )
  })

  it.each([
    ["more pixels than the server decodes", 8_000, 6_000],
    ["a longer side than the server takes", 1_000, 20_000],
  ])(
    "makes a picture with %s small enough, and names it by what it sends",
    async (_, width, height) => {
      const drawn = stubCanvas()
      const prepared = await prepareMangaPage(asBytes(pngFile(width, height)), signal)

      expect(drawn).toHaveLength(1)
      const [size] = drawn
      expect(size!.width * size!.height).toBeLessThanOrEqual(MANGA_MAX_PIXELS)
      expect(Math.max(size!.width, size!.height)).toBeLessThanOrEqual(MANGA_MAX_SIDE_PX)
      // The same shape, as near the limit as it goes.
      expect(size!.width / size!.height).toBeCloseTo(width / height, 2)
      expect(prepared.fingerprint).toBe(sha256(sentFile(prepared.page)))
      expect(prepared.pages).toBe(Math.max(1, Math.ceil(size!.height / (size!.width * 3))))
    },
  )

  // A JPEG has no transparency: see-through paper would come out as black as the lettering.
  it("puts a picture it makes smaller on white", async () => {
    const drawn = stubCanvas()
    await prepareMangaPage(asBytes(pngFile(8_000, 6_000)), signal)
    const [{ width, height, on }] = drawn as [(typeof drawn)[number]]
    expect(on).toEqual([
      `#ffffff 0,0,${width},${height}`,
      expect.stringMatching(new RegExp(`^file \\d 0,0,${width},${height}$`)),
    ])
  })

  it("draws a picture again, smaller, until its file fits", async () => {
    const drawn = stubCanvas((width, height) => (width * height) / 2)
    const big = new Uint8Array(MANGA_MAX_IMAGE_BYTES + 1)
    big.set(pngFile(3_000, 4_500))

    const prepared = await prepareMangaPage(asBytes(big), signal)

    expect(drawn.length).toBeGreaterThan(1)
    const last = drawn.at(-1)!
    expect((last.width * last.height) / 2).toBeLessThanOrEqual(MANGA_MAX_IMAGE_BYTES)
    expect(prepared.page.kind).toBe("image")
  })
})

describe("a canvas page", () => {
  const files = [jpegFile(800, 1200), jpegFile(800, 1200, jpegExif(1))]
  const draws = [
    { source: 0, sx: 0, sy: 0, sw: 800, sh: 600, dx: 0, dy: 600, dw: 800, dh: 600 },
    { source: 1, sx: 0, sy: 600, sw: 800, sh: 600, dx: 0, dy: 0, dw: 800, dh: 600 },
  ]
  const canvas = (overrides: Partial<{ sources: string[]; draws: typeof draws }> = {}) =>
    ({
      kind: "canvas",
      width: 800,
      height: 1200,
      sources: files.map(bytesToBase64),
      draws,
      ...overrides,
    }) as const

  // The server works the fingerprint out again and refuses a request whose two differ.
  it("names the page by its files and how they were drawn, as the contract spells it", async () => {
    const prepared = await prepareMangaPage(canvas(), signal)

    const input = [
      "rf-manga-canvas-v1",
      "800x1200",
      `${sha256(files[0]!)},${sha256(files[1]!)}`,
      "0,0,0,800,600,0,600,800,600;1,0,600,800,600,0,0,800,600",
    ].join("\n")
    expect(prepared.fingerprint).toBe(sha256(input))
    expect(prepared.page).toEqual({
      kind: "canvas",
      width: 800,
      height: 1200,
      sources: files.map(bytesToBase64),
      draws,
    })
  })

  const strips = (count: number, sources: number) =>
    Array.from({ length: count }, (_, index) => {
      const area = { x: 0, y: index * 2, w: 800, h: 2 }
      const from = { sx: area.x, sy: area.y, sw: area.w, sh: area.h }
      return { source: index % sources, ...from, dx: area.x, dy: area.y, dw: area.w, dh: area.h }
    })
  const large = new Uint8Array(MANGA_MAX_IMAGE_BYTES / 2 + 1)
  large.set(files[0]!)

  // All of it, in its order: the last strip may lie over the first.
  it.each([
    [
      "more files",
      {
        sources: Array.from({ length: MANGA_MAX_CANVAS_SOURCES + 1 }, () =>
          bytesToBase64(files[0]!),
        ),
        draws: strips(MANGA_MAX_CANVAS_SOURCES + 1, MANGA_MAX_CANVAS_SOURCES + 1),
      },
    ],
    ["more draws", { draws: strips(MANGA_MAX_CANVAS_DRAWS + 1, 2) }],
    [
      "more paint",
      {
        draws: Array.from({ length: 5 }, () => ({
          ...{ source: 0, sx: 0, sy: 0, sw: 800, sh: 1200 },
          ...{ dx: 0, dy: 0, dw: 800, dh: 1200 },
        })),
      },
    ],
    ["larger files", { sources: [bytesToBase64(large), bytesToBase64(large)] }],
    ["a taller file", { sources: [jpegFile(800, 20_000), files[1]!].map(bytesToBase64) }],
    ["a file of more pixels", { sources: [files[0]!, jpegFile(8_000, 6_000)].map(bytesToBase64) }],
  ])("goes as the picture it makes, with %s than a request carries", async (_, overrides) => {
    const drawn = stubCanvas()
    const page = canvas(overrides)
    const prepared = await prepareMangaPage(page, signal)

    const [{ width, height, on }] = drawn as [(typeof drawn)[number]]
    expect([width, height]).toEqual([800, 1200])
    expect(on.filter((entry) => entry.startsWith("file"))).toEqual(
      page.draws.map(
        ({ source, sx, sy, sw, sh, dx, dy, dw, dh }) =>
          `file ${source} ${[sx, sy, sw, sh, dx, dy, dw, dh].join(",")}`,
      ),
    )
    expect(prepared.page.kind).toBe("image")
    expect(prepared.fingerprint).toBe(sha256(sentFile(prepared.page)))
  })

  it.each([
    ["a draw of a file it doesn't have", { draws: [{ ...draws[0]!, source: 2 }] }],
    ["a draw between pixels", { draws: [{ ...draws[0]!, dx: 0.5 }] }],
    ["a draw from before the file's start", { draws: [{ ...draws[0]!, sx: -1 }] }],
    ["no draws", { draws: [] }],
    ["a file that is no picture", { sources: ["AAAA", bytesToBase64(files[1]!)] }],
  ])("can't send a page with %s", async (_, overrides) => {
    await expect(prepareMangaPage(canvas(overrides), signal)).rejects.toBeInstanceOf(
      MangaUnreadablePageError,
    )
  })
})
