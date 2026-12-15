import { describe, expect, it } from "vitest"
import { bytesToBase64 } from "@/utils/base64"
import { base64Length, imageTokens, readWebpSize } from "../images"

/** The first 30 bytes of a WebP file whose first chunk is `chunk`, with `fill` writing the rest. */
function webpHeader(chunk: "VP8X" | "VP8L" | "VP8 ", fill: (data: Uint8Array) => void): Uint8Array {
  const data = new Uint8Array(30)
  const ascii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index++) data[offset + index] = text.charCodeAt(index)
  }
  ascii(0, "RIFF")
  ascii(8, "WEBP")
  ascii(12, chunk)
  fill(data)
  return data
}

function extended(width: number, height: number): Uint8Array {
  return webpHeader("VP8X", (data) => {
    for (const [offset, value] of [
      [24, width - 1],
      [27, height - 1],
    ] as const) {
      data[offset] = value & 0xff
      data[offset + 1] = (value >> 8) & 0xff
      data[offset + 2] = (value >> 16) & 0xff
    }
  })
}

describe("readWebpSize", () => {
  it("reads the size of an extended WebP, as a canvas writes one with transparency", () => {
    expect(readWebpSize(extended(1568, 882))).toEqual({ width: 1568, height: 882 })
  })

  it("reads the size of a lossless WebP", () => {
    const bits = (300 - 1) | ((200 - 1) << 14)
    const lossless = webpHeader("VP8L", (data) => {
      data[20] = 0x2f
      for (let index = 0; index < 4; index++) data[21 + index] = (bits >>> (8 * index)) & 0xff
    })
    expect(readWebpSize(lossless)).toEqual({ width: 300, height: 200 })
  })

  it("reads the size of a lossy WebP, without the scale in its top bits", () => {
    const lossy = webpHeader("VP8 ", (data) => {
      data.set([0x9d, 0x01, 0x2a], 23)
      // 640 and 480, each with a scale of 1 in its top two bits.
      data.set([0x80, 0x42, 0xe0, 0x41], 26)
    })
    expect(readWebpSize(lossy)).toEqual({ width: 640, height: 480 })
  })

  it("reads the size from base64, as a step carries the image", () => {
    const base64 = bytesToBase64(new Uint8Array([...extended(1200, 900), ...new Uint8Array(500)]))
    expect(readWebpSize(base64)).toEqual({ width: 1200, height: 900 })
  })

  it("reads no size from what is not a WebP", () => {
    const png = new Uint8Array(30)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(readWebpSize(png)).toBeNull()
    expect(readWebpSize(extended(10, 10).slice(0, 20))).toBeNull()
    expect(readWebpSize("not base64 at all!")).toBeNull()
  })
})

describe("imageTokens", () => {
  // A screenshot of a wide window, as it is kept.
  const [width, height] = [1568, 882]

  it("counts an image as each family of models counts it", () => {
    expect(imageTokens("claude", width, height)).toBe(56 * 32)
    expect(imageTokens("openai", width, height)).toBe(Math.ceil(49 * 28 * 1.2))
    expect(imageTokens("gpt-4.1-mini", width, height)).toBe(Math.ceil(49 * 28 * 1.62))
    expect(imageTokens("gemini", width, height)).toBe(1_120)
    expect(imageTokens("deepseek", width, height)).toBe(40 * 23)
    // DeepSeek counts no image past 1,024.
    expect(imageTokens("deepseek", 1568, 1568)).toBe(1_024)
  })

  it("counts an image for GPT-4o mini in tiles, as OpenAI bills it", () => {
    // Brought down to 1365 by 768: three tiles by two.
    expect(imageTokens("gpt-4o-mini", width, height)).toBe(2_833 + 6 * 5_667)
    // Within 768 pixels on its short side, an image is taken as it is.
    expect(imageTokens("gpt-4o-mini", 800, 600)).toBe(2_833 + 4 * 5_667)
    expect(imageTokens("gpt-4o-mini", 300, 200)).toBe(2_833 + 5_667)
    // OpenAI's own example: within 2048 pixels, 1024 by 2048; then 768 by 1536.
    expect(imageTokens("gpt-4o-mini", 2048, 4096)).toBe(2_833 + 6 * 5_667)
  })
})

describe("base64Length", () => {
  it("is four characters for each three bytes begun", () => {
    expect([0, 1, 2, 3, 4, 30].map(base64Length)).toEqual([0, 4, 4, 4, 8, 40])
  })
})
