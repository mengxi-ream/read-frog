import { describe, expect, it } from "vitest"
import { ChatImageError, fitWithin, prepareChatImage } from "../prepare-image"

describe("fitWithin", () => {
  it("makes an image larger than the longest side kept smaller, its shape as it was", () => {
    // A Retina screenshot of a wide window, and a phone's photo held upright.
    expect(fitWithin(2940, 1654)).toEqual({ width: 1568, height: 882 })
    expect(fitWithin(3024, 4032)).toEqual({ width: 1176, height: 1568 })
  })

  it("keeps an image that fits as it is", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitWithin(1568, 1568)).toEqual({ width: 1568, height: 1568 })
  })

  it("keeps a sliver at least a pixel across", () => {
    expect(fitWithin(20_000, 2)).toEqual({ width: 1568, height: 1 })
  })
})

describe("prepareChatImage", () => {
  async function problemOf(file: Blob) {
    const error: unknown = await prepareChatImage(file).catch((caught: unknown) => caught)
    return error instanceof ChatImageError ? error.problem : error
  }

  it("refuses, before reading it, an image no browser here decodes", async () => {
    expect(await problemOf(new Blob(["x"], { type: "image/heic" }))).toBe("unreadable")
    expect(await problemOf(new Blob(["<svg/>"], { type: "image/svg+xml" }))).toBe("unreadable")
  })

  it("refuses a file larger than it reads", async () => {
    const huge = new Blob([new Uint8Array(20 * 1024 * 1024 + 1)], { type: "image/png" })
    expect(await problemOf(huge)).toBe("tooLarge")
  })
})
