import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { bytesToBase64 } from "@/utils/base64"
import { gifFile, jpegFile, pngFile } from "@/utils/manga/__tests__/image-files"
import { MANGA_MAX_IMAGE_BYTES, MANGA_MAX_PIXELS, MANGA_MAX_SIDE_PX } from "@/utils/manga/contract"
import { MangaSkippedPageError, MangaUnreadablePageError, prepareMangaPage } from "../page-source"

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex")
const signal = new AbortController().signal

function asBytes(file: Uint8Array) {
  return { kind: "bytes", base64: bytesToBase64(file) } as const
}

/** What the browser draws a picture too big to send into: a JPEG of the size drawn. */
function stubCanvas(fileSize: (width: number, height: number) => number = () => 500_000) {
  const drawn: { width: number; height: number; on: string[] }[] = []
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn<(blob: Blob) => Promise<unknown>>(async (blob) => {
      const { readMangaImageInfo } = await import("@/utils/manga/image-info")
      const info = readMangaImageInfo(new Uint8Array(await blob.arrayBuffer()))!
      return { width: info.width, height: info.height, close: () => {} }
    }),
  )
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      private readonly on: string[] = []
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
          drawImage: () => on.push("picture"),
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

  it("counts a long strip as the pages it is long", async () => {
    const prepared = await prepareMangaPage(asBytes(pngFile(800, 9_000)), signal)
    expect(prepared.pages).toBe(4)
  })

  it.each([
    ["an animated picture", gifFile(640, 960, 2)],
    ["an icon", pngFile(180, 180)],
    ["a banner", pngFile(1200, 150)],
  ])("leaves %s as it is", async (_, file) => {
    await expect(prepareMangaPage(asBytes(file), signal)).rejects.toBeInstanceOf(
      MangaSkippedPageError,
    )
  })

  it("can't send a file the server doesn't read", async () => {
    const page = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")
    await expect(prepareMangaPage(asBytes(page), signal)).rejects.toBeInstanceOf(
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
      const sent = Uint8Array.from(atob((prepared.page as { data: string }).data), (char) =>
        char.charCodeAt(0),
      )
      expect(prepared.fingerprint).toBe(sha256(sent))
      expect(prepared.pages).toBe(Math.max(1, Math.ceil(size!.height / (size!.width * 3))))
    },
  )

  // A JPEG has no transparency: see-through paper would come out as black as the lettering.
  it("puts a picture it makes smaller on white", async () => {
    const drawn = stubCanvas()
    await prepareMangaPage(asBytes(pngFile(8_000, 6_000)), signal)
    const [{ width, height, on }] = drawn as [(typeof drawn)[number]]
    expect(on).toEqual([`#ffffff 0,0,${width},${height}`, "picture"])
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
  const files = [jpegFile(800, 1200), jpegFile(800, 1200, 1)]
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

  it.each([
    ["more files than a request carries", { sources: Array.from({ length: 5 }, () => "AAAA") }],
    ["a draw of a file it doesn't have", { draws: [{ ...draws[0]!, source: 2 }] }],
    ["a draw between pixels", { draws: [{ ...draws[0]!, dx: 0.5 }] }],
    ["a draw from before the file's start", { draws: [{ ...draws[0]!, sx: -1 }] }],
    ["no draws", { draws: [] }],
  ])("can't send a page with %s", async (_, overrides) => {
    await expect(prepareMangaPage(canvas(overrides), signal)).rejects.toBeInstanceOf(
      MangaUnreadablePageError,
    )
  })
})
