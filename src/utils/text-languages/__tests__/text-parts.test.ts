import { describe, expect, it } from "vitest"
import { cutIntoParts } from "../text-parts"

const getSystems = (text: string) => cutIntoParts(text).map((part) => part.system)

describe("cutIntoParts", () => {
  it.each([
    ["a term in a Chinese sentence", "用 Photoshop 修图", ["CJK"]],
    ["a Chinese word in an English sentence", "好 means good in Chinese", ["Latn"]],
    ["three names in a row", "Nginx、MySQL、Redis 的区别", ["CJK"]],
    ["a longer name than the Chinese around it", "发布：《HelloGitHub》第129期", ["CJK"]],
    ["a name of several words", "使用 React Server Components 可以在服务器上渲染", ["CJK"]],
    ["a name with more words than the text", "Обзор игры The Last of Us", ["Cyrl"]],
    ["a term, where the first word has a capital", "Функция malloc", ["Cyrl"]],
  ])("leaves out %s", (_, text, systems) => {
    expect(getSystems(text)).toEqual(systems)
  })

  it("keeps the title of an article, although its words have capitals", () => {
    const source =
      "Nehlig, Astrid. Effects of Coffee on the Gastro-Intestinal Tract.（原始内容存档于2021年）"
    expect(getSystems(source)).toEqual(["Latn", "CJK"])
  })

  it("keeps both languages of a bilingual sentence, the larger one first", () => {
    const parts = cutIntoParts("提交申请后请耐心等待。Please wait patiently.")
    expect(parts.map(({ system, weight }) => [system, weight])).toEqual([
      ["CJK", 25],
      ["Latn", 19],
    ])
  })

  it("keeps kana and Chinese characters together, and Hangul apart", () => {
    expect(getSystems("東京の天気はいいです")).toEqual(["CJK"])
    expect(getSystems("東京の天気はいいです 서울 날씨가 정말 좋아요")).toEqual(["CJK", "Hang"])
  })

  it.each([
    "https://example.com/read-this-long-path",
    "www.example.com/about-us-page",
    "someone.with.a.name@mail.example.com",
    "com.example.some.package",
    "anIdentifierInCamelCase",
    "an_identifier_in_snake_case",
  ])("does not count %s as text, and keeps the Chinese written against it", (address) => {
    const [chinese, ...others] = cutIntoParts(`请查看${address}这里的说明`)
    expect(chinese?.text.replace(/\s/g, "")).toBe("请查看这里的说明")
    expect(others).toEqual([])
  })

  // Each of these once had a pattern start over at every letter.
  it.each(["a", "é", "汉", "aé", "a.", "ก"])(
    "reads a long line of %s without spaces in one go",
    (unit) => {
      expect(() => cutIntoParts(unit.repeat(200_000))).not.toThrow()
    },
  )
})
