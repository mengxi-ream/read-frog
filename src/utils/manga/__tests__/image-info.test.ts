import { describe, expect, it } from "vitest"
import { readMangaImageInfo } from "../image-info"
import {
  avifFile,
  gifFile,
  jpegExif,
  jpegFile,
  jpegXmp,
  pngAnimation,
  pngExif,
  pngFile,
  webpFile,
} from "./image-files"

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

  // Browsers show it so, and the server turns it too: its boxes are in those pixels.
  it.each([
    ["a JPEG", jpegFile(1200, 1800, jpegExif(6))],
    ["a little-endian JPEG", jpegFile(1200, 1800, jpegExif(6, { little: true }))],
    // As cameras and Photoshop write them.
    ["a JPEG with XMP after its EXIF", jpegFile(1200, 1800, jpegExif(6), jpegXmp())],
    ["a JPEG whose first EXIF block says so", jpegFile(1200, 1800, jpegExif(6), jpegExif(1))],
    ["a PNG", pngFile(1200, 1800, pngExif(6))],
  ])("swaps the sides of %s that its EXIF turns a quarter", (_, file) => {
    expect(readMangaImageInfo(file)).toMatchObject({ width: 1800, height: 1200 })
  })

  it.each([
    ["upside down", jpegFile(1200, 1800, jpegExif(3))],
    ["whose second EXIF block turns it", jpegFile(1200, 1800, jpegExif(1), jpegExif(6))],
    [
      "whose orientation isn't a SHORT",
      jpegFile(1200, 1800, jpegExif(6, { little: true, kind: 4 })),
    ],
    [
      "with its EXIF after the image data of a PNG",
      Uint8Array.from([...pngFile(1200, 1800), ...pngExif(6)]),
    ],
  ])("leaves the sides of a picture %s, as the server does", (_, file) => {
    expect(readMangaImageInfo(file)).toMatchObject({ width: 1200, height: 1800 })
  })

  it.each([
    ["a GIF of two frames", gifFile(640, 960, 2)],
    ["an animated PNG", pngFile(640, 960, pngAnimation())],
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
