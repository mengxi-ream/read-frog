import { describe, expect, it } from "vitest"
import { splitTextByLength, splitTextByUtf8Bytes } from "../chunk"

function getUtf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

describe("splitTextByUtf8Bytes", () => {
  it("splits long CJK text into chunks within byte limit", () => {
    const text = "你好世界".repeat(800)
    const chunks = splitTextByUtf8Bytes(text, 1800, 60)

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => getUtf8Bytes(chunk) <= 1800)).toBe(true)
  })

  it("does not split inside html entities when possible", () => {
    const text = "hello &amp; welcome"
    const chunks = splitTextByUtf8Bytes(text, 8, 10)

    expect(chunks[0]?.includes("&")).toBe(false)
  })

  it("keeps surrogate pairs intact when splitting by bytes", () => {
    const text = "🙂🙂🙂"
    const chunks = splitTextByUtf8Bytes(text, 5, 10)

    expect(chunks.every((chunk) => !chunk.includes("\uFFFD"))).toBe(true)
    expect(chunks.join("")).toBe(text)
  })

  it("never returns a chunk that exceeds the byte limit after boundary adjustment", () => {
    const maxBytes = 9
    const chunks = splitTextByUtf8Bytes("你你你 你好", maxBytes, 10)

    expect(chunks.every((chunk) => getUtf8Bytes(chunk) <= maxBytes)).toBe(true)
  })

  it("throws when chunk count exceeds the configured limit", () => {
    const text = "a ".repeat(200)

    expect(() => splitTextByUtf8Bytes(text, 5, 2)).toThrowError(/max 2 chunks/i)
  })
})

describe("splitTextByLength", () => {
  // Three UTF-8 bytes a character: split by bytes, 500 would cut every ~166 characters.
  const sentence = "人工智能技术正在改变我们阅读外语文章的方式。"

  it("fills each chunk up to the length limit with CJK text", () => {
    const text = sentence.repeat(27)

    const chunks = splitTextByLength(text, 500)

    expect(chunks.length).toBe(2)
    expect(chunks.every((chunk) => chunk.length <= 500)).toBe(true)
    expect(chunks.join("")).toBe(text)
  })

  it("cuts at the end of a sentence rather than inside a word", () => {
    const chunks = splitTextByLength(sentence.repeat(27), 500)

    expect(chunks.slice(0, -1).every((chunk) => chunk.endsWith("。"))).toBe(true)
  })

  it("keeps surrogate pairs intact", () => {
    const text = "🙂🙂🙂"

    const chunks = splitTextByLength(text, 3)

    expect(chunks).toEqual(["🙂", "🙂", "🙂"])
  })
})
