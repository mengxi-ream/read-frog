import { describe, expect, it } from "vitest"
import { base64ToBytes, bytesToBase64 } from "../base64"

describe("base64", () => {
  it("round-trips every byte value", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index)
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes)
  })

  it("encodes buffers larger than one argument list", () => {
    const bytes = new Uint8Array(300_000).fill(7)
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"))
  })

  it("encodes an empty buffer as an empty string", () => {
    expect(bytesToBase64(new Uint8Array())).toBe("")
    expect(base64ToBytes("")).toEqual(new Uint8Array())
  })
})
