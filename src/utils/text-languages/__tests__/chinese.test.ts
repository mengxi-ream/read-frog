import { describe, expect, it } from "vitest"
import { readCjk } from "../chinese"
import { cutIntoParts } from "../text-parts"

const read = (text: string) => {
  const [part] = cutIntoParts(text)
  const { isJapanese, chinese } = readCjk(part!.text, part!.kana)
  return isJapanese ? ["ja"] : chinese
}

describe("readCjk", () => {
  it.each([
    ["设置", ["zh-Hans"]],
    ["这是一个用简体字写成的句子", ["zh-Hans"]],
    ["這是一個用繁體字寫成的句子，長度超過二十五個字，不會再被當成粵語", ["zh-Hant"]],
    ["你食咗飯未呀？我哋去睇戲啦", ["yue"]],
  ])("tells the kind of Chinese of %s", (text, languages) => {
    expect(read(text)).toEqual(languages)
  })

  it("leaves open what the characters leave open", () => {
    expect(read("其他")).toEqual(["zh-Hans", "zh-Hant"])
    expect(read("設定")).toEqual(["zh-Hant"])
  })

  it.each([
    ["設定", true],
    ["设置", false],
    ["這是一個用繁體字寫成的句子，長度超過二十五個字，不會再被當成粵語", false],
  ])("says whether %s is too short to rule Cantonese out", (text, expected) => {
    expect(readCjk(text, 0).mayBeCantonese).toBe(expected)
  })

  it.each([
    "日本国憲法の改正手続に関する法律",
    "人々の様々な意見",
    "中国語の「你好」は、こんにちはという意味です",
  ])("reads %s as Japanese", (text) => {
    expect(read(text)).toEqual(["ja"])
  })

  it.each([
    ["独立行政法人国立文化財機構", true],
    ["会社概要", true],
    ["设置", false],
    ["你食咗飯未呀", false],
    // Every character is in the Japanese standard, but Japanese now writes 触 and 恋.
    ["指尖相觸，戀戀不捨", false],
  ])("says whether %s can be Japanese without kana", (text, expected) => {
    expect(readCjk(text, 0).mayBeJapanese).toBe(expected)
  })

  it.each(["奈雪の茶创立于深圳，是一家中国茶饮品牌", "《君の名は。》是新海诚执导的动画电影"])(
    "reads %s as Chinese, whatever kana a name in it has",
    (text) => {
      expect(read(text)).toEqual(["zh-Hans"])
    },
  )
})
