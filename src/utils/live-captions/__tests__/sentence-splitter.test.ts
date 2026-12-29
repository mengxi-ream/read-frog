import { describe, expect, it } from "vitest"
import { getSpokenLength, SentenceSplitter } from "../sentence-splitter"

const createSplitter = () => new SentenceSplitter({ stableAfter: 2, maxLetters: 160 })

/** Feeds a transcript that grows by one character at a time, as a service sends it. */
function replay(transcript: string): string[] {
  const splitter = createSplitter()
  const sentences: string[] = []
  for (let end = 1; end <= transcript.length; end++) {
    sentences.push(...splitter.update(transcript.slice(0, end)).sentences)
  }
  return [...sentences, ...splitter.finish(transcript)]
}

describe("splitting at full stops", () => {
  it.each([
    [
      "ja",
      "本日は晴れです。明日は雨が降るでしょう！傘は要りますか？",
      ["本日は晴れです。", "明日は雨が降るでしょう！", "傘は要りますか？"],
    ],
    [
      "zh",
      "今天天气很好。我们去公园吧！你想去吗？",
      ["今天天气很好。", "我们去公园吧！", "你想去吗？"],
    ],
    ["zh-TW", "會議開始了。請坐。", ["會議開始了。", "請坐。"]],
    ["en", "Dr. Smith is here. He is early!", ["Dr. Smith is here.", "He is early!"]],
  ])("cuts %s at the end of each sentence", (_language, transcript, sentences) => {
    expect(replay(transcript)).toEqual(sentences)
  })

  it.each([
    ["zh", "增长了3.5个百分点。", ["增长了3.5个百分点。"]],
    ["zh", "请访问example.com查看。", ["请访问example.com查看。"]],
    ["ja", "OpenAI Inc.の発表です。次です。", ["OpenAI Inc.の発表です。", "次です。"]],
  ])("does not take a dot inside %s text for a full stop", (_language, transcript, sentences) => {
    expect(replay(transcript)).toEqual(sentences)
  })

  it.each([
    ["ja", "彼は「もう帰る。」と言った。次の日。", ["彼は「もう帰る。」と言った。", "次の日。"]],
    ["zh", "他说：“走吧。”然后离开了。", ["他说：“走吧。”", "然后离开了。"]],
  ])("keeps the closing quote with the %s sentence", (_language, transcript, sentences) => {
    expect(replay(transcript)).toEqual(sentences)
  })

  it("reads Japanese that comes with a space between words", () => {
    expect(replay("今日 は 晴れ です 。 明日 は 雨 です 。")).toEqual([
      "今日は晴れです。",
      "明日は雨です。",
    ])
  })
})

describe("splitting without full stops", () => {
  it("ends a Japanese sentence at a polite ending", () => {
    expect(
      replay("本日は新しい経済対策について説明いたしますまず物価高への対応についてです"),
    ).toEqual(["本日は新しい経済対策について説明いたします", "まず物価高への対応についてです"])
  })

  it.each([
    "この問題は以前から指摘されておりましたが対応が遅れました",
    "明日は雨が降ると思いますので傘を持ってきてください",
    "ただいま確認しておりますのでもうしばらくそのままお待ちくださいませ",
    "もし時間がありましたら会場の外もご覧になってください",
  ])("does not end a Japanese sentence that a particle carries on: %s", (transcript) => {
    expect(replay(transcript)).toEqual([transcript])
  })

  it("cuts Chinese that never stops at a comma, and loses nothing", () => {
    const transcript =
      "我们今年的工作重点是继续扩大国内需求，同时推动科技创新和产业升级，并且进一步改善营商环境，让更多的中小企业能够得到实际的支持，这样才能稳定就业"
    const sentences = replay(transcript)
    expect(sentences.length).toBeGreaterThan(1)
    expect(sentences.join("")).toBe(transcript)
    for (const sentence of sentences.slice(0, -1)) expect(sentence).toMatch(/，$/)
  })

  it.each([
    ["zh", "我们今年的工作重点是继续扩大国内需求同时推动科技创新和产业升级".repeat(3)],
    ["ja", "経済の好循環を実現するために必要な政策を一つずつ丁寧に積み上げていく".repeat(4)],
  ])("cuts %s that has no marks at all, and loses nothing", (_language, transcript) => {
    const sentences = replay(transcript)
    expect(sentences.length).toBeGreaterThan(1)
    expect(sentences.join("")).toBe(transcript)
    for (const sentence of sentences) expect(sentence.length).toBeLessThanOrEqual(70)
  })
})

describe("a transcript that is reworded", () => {
  it("waits until two transcripts in a row agree on the full stop", () => {
    const splitter = createSplitter()
    expect(splitter.update("今天很好。").sentences).toEqual([])
    expect(splitter.update("今天很好，我们").sentences).toEqual([])
    expect(splitter.update("今天很好，我们走。").sentences).toEqual([])
    expect(splitter.update("今天很好，我们走。然后").sentences).toEqual(["今天很好，我们走。"])
  })

  it.each([
    ["今日は腫れです。明日は雨", "明日は雨"],
    ["今日は晴れです、明日は雨", "明日は雨"],
    ["今日は晴れです明日は雨", "明日は雨"],
    ["えー今日は晴れですね。明日は雨", "明日は雨"],
  ])("goes on after a finished sentence that later reads %s", (transcript, tail) => {
    const splitter = createSplitter()
    splitter.update("今日は晴れです。")
    expect(splitter.update("今日は晴れです。").sentences).toEqual(["今日は晴れです。"])
    expect(splitter.update(transcript)).toMatchObject({ sentences: [], tail })
  })

  it.each([
    [
      "It costs one hundred and twenty three dollars.",
      "It costs $123. That is a lot.",
      "That is a lot.",
    ],
    [
      "It costs one hundred and five dollars.",
      "It costs $105 that is a lot.",
      "$105 that is a lot.",
    ],
    ["It is five thirty.", "It is 5:30. Next we go.", "Next we go."],
    ["We won it.", "We won. It was great.", "It was great."],
    ["We won it.", "We won at. It was great.", "It was great."],
    ["He said it.", "He said Italy is nice.", "Italy is nice."],
    ["They were resaid.", "They were reseed and gone.", "and gone."],
    ["今日は晴れですね。", "今日は晴れです明日は雨です。", "明日は雨です。"],
    ["他们已经走了。", "他们已经走我们也走吧。", "我们也走吧。"],
    ["他们已经走了。", "他们已经走啦。我们也走吧。", "我们也走吧。"],
  ])("loses nothing after %s when it later reads %s", (before, after, rest) => {
    const splitter = createSplitter()
    splitter.update(before)
    expect(splitter.update(before).sentences).toEqual([before])
    expect(splitter.finish(after).join(" ")).toBe(rest)
  })

  it("finds its place in a long transcript reworded all over, quickly", () => {
    const sentences = Array.from(
      { length: 300 },
      (_, i) => `Item ${i} was sent to town ${i * 7} today.`,
    )
    const splitter = createSplitter()
    const before = sentences.join(" ")
    splitter.update(before)
    expect(splitter.update(before).sentences).toHaveLength(300)
    const after = `${before.replaceAll("was sent", "got")} And one more`
    const startedAt = performance.now()
    for (let i = 0; i < 5; i++) expect(splitter.update(after).tail).toBe("And one more")
    // Far below what comparing all of it took: 259 ms for 6,200 characters.
    expect((performance.now() - startedAt) / 5).toBeLessThan(100)
  })

  it("does not start over when a long transcript is replaced by another", () => {
    const splitter = createSplitter()
    const before = Array.from({ length: 80 }, (_, i) => `alpha${i} beta.`).join(" ")
    splitter.update(before)
    splitter.update(before)
    const other = Array.from({ length: 300 }, () => "完").join("")
    expect(splitter.finish(other).join("").length).toBeLessThan(100)
  })
})

describe("the tail", () => {
  it("is stable up to the last whole word that two transcripts agree on", () => {
    const splitter = createSplitter()
    splitter.update("我们讨论经")
    expect(splitter.update("我们讨论经济问题")).toEqual({
      sentences: [],
      tail: "我们讨论经济问题",
      stableTail: "我们讨论",
    })
  })

  it("starts over after the transcript is final", () => {
    const splitter = createSplitter()
    splitter.update("你好。")
    expect(splitter.finish("你好。再见")).toEqual(["你好。", "再见"])
    expect(splitter.update("你好。").tail).toBe("你好。")
    expect(splitter.finish("你好。")).toEqual(["你好。"])
    expect(splitter.finish("。")).toEqual([])
  })
})

it("does not measure Chinese with a full stop as Japanese", () => {
  expect(getSpokenLength("今天很好。")).toBeGreaterThan(getSpokenLength("今天很好"))
  expect(getSpokenLength("今天很好。")).toBeGreaterThan(getSpokenLength("今日はいい"))
})

describe("English", () => {
  it("does not lose a word when the final transcript has fewer words", () => {
    const splitter = createSplitter()
    splitter.update("we have twenty five people. now")
    expect(splitter.update("we have twenty five people. now").sentences).toEqual([
      "we have twenty five people.",
    ])
    expect(splitter.finish("We have 25 people. Now we go home.")).toEqual(["Now we go home."])
  })

  it("never finishes a word that is reworded before it settles", () => {
    const splitter = createSplitter()
    splitter.update("i mean BC")
    splitter.update("i mean BC is")
    splitter.update("i mean BBC is good.")
    expect(splitter.update("i mean BBC is good. and").sentences).toEqual(["i mean BBC is good."])
  })

  it("does not take the start of a longer word for stable", () => {
    const splitter = createSplitter()
    splitter.update("we saw the")
    expect(splitter.update("we saw then a").stableTail).toBe("we saw")
    expect(splitter.update("we saw then a car").stableTail).toBe("we saw then a")
  })

  it("cuts a sentence that runs on between words, and loses nothing", () => {
    const transcript = Array.from({ length: 60 }, (_, index) => `word${index}`).join(" ")
    const sentences = replay(transcript)
    expect(sentences.join(" ")).toBe(transcript)
    for (const sentence of sentences) expect(sentence.length).toBeLessThanOrEqual(160)
  })

  it("waits for as many transcripts to agree as it is told to", () => {
    const splitter = new SentenceSplitter({ stableAfter: 3, maxLetters: 160 })
    splitter.update("done.")
    expect(splitter.update("done. next").sentences).toEqual([])
    expect(splitter.update("done. next word").sentences).toEqual(["done."])
  })

  it("keeps a finished sentence when the transcript gets shorter", () => {
    const splitter = createSplitter()
    splitter.update("keep this. plus")
    splitter.update("keep this. plus more")
    expect(splitter.update("keep this.")).toEqual({ sentences: [], tail: "", stableTail: "" })
  })
})
