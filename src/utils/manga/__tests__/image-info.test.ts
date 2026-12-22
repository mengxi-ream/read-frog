import { describe, expect, it } from "vitest"
import { readMangaImageInfo } from "../image-info"
import { avifFile, gifFile, jpegFile, pngFile, webpFile } from "./image-files"

describe("readMangaImageInfo", () => {
  it.each([
    ["a JPEG", jpegFile(1200, 1800), { type: "image/jpeg", width: 1200, height: 1800 }],
    ["a PNG", pngFile(900, 1400), { type: "image/png", width: 900, height: 1400 }],
    ["a GIF", gifFile(640, 960, 1), { type: "image/gif", width: 640, height: 960 }],
    ["a lossy WebP", webpFile("VP8 ", 720, 1080), { type: "image/webp", width: 720, height: 1080 }],
    [
      "a lossless WebP",
      webpFile("VP8L", 720, 1080),
      { type: "image/webp", width: 720, height: 1080 },
    ],
    [
      "an extended WebP",
      webpFile("VP8X", 4096, 16_000),
      { type: "image/webp", width: 4096, height: 16_000 },
    ],
    ["an AVIF", avifFile(1000, 1500), { type: "image/avif", width: 1000, height: 1500 }],
  ])("reads the size of %s", (_, file, expected) => {
    expect(readMangaImageInfo(file)).toEqual({ ...expected, animated: false })
  })

  // The server turns the picture as the browser shows it, so its boxes are in those pixels.
  it("swaps the sides of a JPEG its EXIF orientation turns a quarter", () => {
    expect(readMangaImageInfo(jpegFile(1200, 1800, 6))).toMatchObject({ width: 1800, height: 1200 })
    expect(readMangaImageInfo(jpegFile(1200, 1800, 3))).toMatchObject({ width: 1200, height: 1800 })
  })

  it.each([
    ["a GIF of two frames", gifFile(640, 960, 2)],
    ["an animated PNG", pngFile(640, 960, true)],
    ["an animated WebP", webpFile("VP8X", 640, 960, true)],
    ["an AVIF image sequence", avifFile(640, 960, true)],
  ])("tells %s is animated", (_, file) => {
    expect(readMangaImageInfo(file)?.animated).toBe(true)
  })

  it.each([
    ["an SVG", new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10"/>')],
    ["a BMP", Uint8Array.from([0x42, 0x4d, ...Array.from({ length: 30 }, () => 0)])],
    ["a cut-off file", Uint8Array.from([0xff, 0xd8, 0xff])],
    ["an HTML error page", new TextEncoder().encode("<!doctype html><title>403</title>")],
  ])("doesn't take %s", (_, file) => {
    expect(readMangaImageInfo(file)).toBeNull()
  })
})
