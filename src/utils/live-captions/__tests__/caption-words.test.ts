import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  CORRECTABLE_MS,
  createSpokenWords,
  createWordQueue,
  READER_SPEAKER,
  WORD_INTERVAL_MS,
} from "../caption-words"

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const pass = (ms: number) => void vi.advanceTimersByTime(ms)

function setup() {
  const onChange = vi.fn<() => void>()
  const queue = createWordQueue(onChange)
  const text = () =>
    queue
      .words()
      .map((word) => word.text)
      .join("")
      .replace(/\s+/g, " ")
  return { queue, text, onChange }
}

describe("createWordQueue", () => {
  it("lets the first word out at once and the others one at a time", () => {
    const { queue, text, onChange } = setup()
    queue.append("we will see it")
    expect(text()).toBe("we ")
    pass(WORD_INTERVAL_MS)
    expect(text()).toBe("we will ")
    pass(WORD_INTERVAL_MS * 2)
    expect(text()).toBe("we will see it")
    expect(onChange).toHaveBeenCalledTimes(4)
  })

  it("keeps the words on screen as they are when more come", () => {
    const { queue } = setup()
    queue.append("one two")
    pass(1_000)
    const before = queue.words()
    queue.append(" three")
    pass(1_000)
    expect(queue.words().slice(0, 2)).toEqual(before)
  })

  it("lets a long burst out within a second and a half or so", () => {
    const { queue } = setup()
    queue.append(Array.from({ length: 100 }, (_, index) => `w${index}`).join(" "))
    pass(3_500)
    expect(queue.words()).toHaveLength(100)
  })

  it("catches up where the browser holds its timers back", () => {
    const { queue, text } = setup()
    queue.append("a b c d e f")
    vi.setSystemTime(Date.now() + 1_000)
    vi.advanceTimersToNextTimer()
    expect(text()).toBe("a b c d e f")
  })

  it("puts pieces of a word together, and no space between Chinese phrases", () => {
    const { queue, text } = setup()
    queue.append(" the Chong")
    queue.append("qing road")
    pass(1_000)
    expect(text()).toBe("the Chongqing road")

    queue.clear()
    queue.append("美国政府。")
    queue.append(" 那现在，")
    queue.append(" Truth Social")
    queue.append(" 上的")
    pass(1_000)
    expect(text()).toBe("美国政府。那现在， Truth Social 上的")
  })

  it("keeps two utterances apart only where the script has spaces", () => {
    const { queue, text } = setup()
    for (const utterance of ["Thank you.", "Sure.", "好的。", "谢谢"]) {
      queue.append(utterance)
      queue.separate()
    }
    pass(1_000)
    expect(text()).toBe("Thank you. Sure.好的。谢谢")
  })

  it("holds no more than a box needs", () => {
    const { queue } = setup()
    for (let index = 0; index < 400; index++) {
      queue.append(` w${index}`)
      pass(WORD_INTERVAL_MS)
    }
    expect(queue.words().length).toBeLessThanOrEqual(121)
    expect(queue.words().at(-1)?.text).toBe(" w399")
  })
})

describe("createSpokenWords", () => {
  function speak() {
    const { queue, text } = setup()
    const spoken = createSpokenWords(queue)
    return {
      queue,
      text,
      hear: (said: string) => spoken.handleEvent({ kind: "partial", text: said }),
      finish: (said: string) => spoken.handleEvent({ kind: "final", text: said }),
    }
  }

  it("shows words as soon as they are heard, and corrects them", () => {
    const { text, hear } = speak()
    hear("of the str")
    pass(WORD_INTERVAL_MS * 3)
    expect(text()).toBe("of the str")
    hear("of the strongback")
    pass(WORD_INTERVAL_MS * 3)
    expect(text()).toBe("of the strongback")
    hear("Of the Strongback")
    pass(WORD_INTERVAL_MS * 3)
    expect(text()).toBe("Of the Strongback")
  })

  it("corrects only what is new", () => {
    const { text, hear, finish } = speak()
    hear("one tue three")
    pass(CORRECTABLE_MS)
    hear("one two three four")
    pass(200)
    expect(text()).toBe("one tue three four")
    finish("one two three for five.")
    pass(200)
    expect(text()).toBe("one tue three for five.")
  })

  it.each([
    ["I want to go home", "I really want to go home now", "I want to go home now"],
    ["I really want to go home", "I want to go home now", "I really want to go home now"],
    ["we saw it, then", "We see it, then left", "we saw it, then left"],
    ["我想回家", "我真的想回家了", "我想回家了"],
    ["one two three", "one too", "one two three"],
  ])("goes on after old words that are heard anew: %s", (before, after, shown) => {
    const { text, hear } = speak()
    hear(before)
    pass(CORRECTABLE_MS)
    hear(after)
    pass(1_000)
    expect(text()).toBe(shown)
  })

  it("corrects new words after old ones that are heard anew", () => {
    const { text, hear, finish } = speak()
    finish("Hello.")
    hear("I want to go")
    pass(CORRECTABLE_MS)
    hear("I really want to go home")
    pass(200)
    hear("I rarely want to go hone")
    pass(200)
    expect(text()).toBe("Hello. I want to go hone")
    finish("I want to go home.")
    pass(200)
    expect(text()).toBe("Hello. I want to go home.")
  })

  it("leaves the utterances before as they are", () => {
    const { text, hear, finish } = speak()
    finish("Hello.")
    hear("we see")
    pass(200)
    hear("we saw")
    pass(200)
    expect(text()).toBe("Hello. we saw")
  })

  it("keeps an utterance apart from the one before when its first word is corrected", () => {
    const { queue, hear, finish } = speak()
    finish("Hello.")
    hear("one")
    pass(200)
    hear("One")
    pass(200)
    const shown = queue.words().map((word) => word.text)
    expect(shown.join("")).toBe("Hello. One")
  })

  it("lets the rest of an utterance out when it is final", () => {
    const { text, hear, finish } = speak()
    hear("all of")
    finish("all of it.")
    pass(WORD_INTERVAL_MS * 3)
    expect(text()).toBe("all of it.")
  })

  it("keeps the spaces of Chinese out", () => {
    const { text, finish } = speak()
    finish("今日 は 晴れ。")
    pass(1_000)
    expect(text()).toBe("今日は晴れ。")
  })

  it("does not say again what was cleared during an utterance", () => {
    const { queue, text, hear } = speak()
    hear("one two")
    pass(1_000)
    queue.clear()
    hear("one two three")
    pass(WORD_INTERVAL_MS)
    expect(text()).toBe("three")
  })

  it("knows who says each word, and corrects it while it is new", () => {
    const { queue } = setup()
    const spoken = createSpokenWords(queue)
    const hear = (...turns: [speaker: string, text: string][]) => {
      spoken.handleEvent({
        kind: "partial",
        text: turns.map(([, text]) => text).join(""),
        turns: turns.map(([speaker, text]) => ({ speaker, text })),
      })
      pass(1_000)
    }
    const said = () => queue.words().map(({ speaker, text }) => [speaker, text])

    hear(["1", "Thanks. Um,"])
    hear(["1", "Thanks."], ["2", " Um, no"])
    expect(said()).toEqual([
      ["1", "Thanks."],
      ["2", " Um, "],
      ["2", "no"],
    ])

    pass(CORRECTABLE_MS)
    hear(["1", "Thanks. Um, no"], ["2", " way"])
    expect(said().slice(1)).toEqual([
      ["2", " Um, "],
      ["2", "no"],
      ["2", " way"],
    ])
  })

  it("corrects what the reader says without touching what others said meanwhile", () => {
    const { queue } = setup()
    const others = createSpokenWords(queue)
    const reader = createSpokenWords(queue, true)
    const says = (text: string) => reader.handleEvent({ kind: "partial", text })
    others.handleEvent({ kind: "final", text: "Hi.", turns: [{ speaker: "1", text: "Hi." }] })
    reader.handleEvent({ kind: "final", text: "Yes." })
    others.handleEvent({ kind: "partial", text: "so we", turns: [{ speaker: "1", text: "so we" }] })
    says("I thing")
    others.handleEvent({
      kind: "partial",
      text: "so we go",
      turns: [{ speaker: "1", text: "so we go" }],
    })
    says("I think so")
    pass(1_000)
    const bySpeaker = (isReader: boolean) =>
      queue
        .words()
        .filter(({ speaker }) => (speaker === READER_SPEAKER) === isReader)
        .map(({ text }) => text)
        .join("")
    expect(bySpeaker(false)).toBe("Hi. so we go")
    expect(bySpeaker(true).trim()).toBe("Yes. I think so")
    const ids = queue.words().map(({ id }) => id)
    expect(ids).toEqual(ids.toSorted((a, b) => a - b))
  })

  it("leaves nothing of a first word whose speaker is corrected", () => {
    const { queue } = setup()
    const spoken = createSpokenWords(queue)
    const hear = (kind: "partial" | "final", speaker: string, text: string) => {
      spoken.handleEvent({ kind, text, turns: [{ speaker, text }] })
      pass(500)
    }
    hear("final", "2", "Hello there.")
    hear("partial", "1", "One")
    hear("partial", "2", "One two")
    const words = queue.words()
    expect(words.map(({ text }) => text).join("")).toBe("Hello there. One two")
    expect(new Set(words.map(({ speaker }) => speaker))).toEqual(new Set(["2"]))
  })

  it("leaves no space behind as a word of its own", () => {
    const { queue } = setup()
    const spoken = createSpokenWords(queue)
    const hear = (...turns: [speaker: string, text: string][]) =>
      spoken.handleEvent({
        kind: "partial",
        text: "",
        turns: turns.map(([speaker, text]) => ({ speaker, text })),
      })
    hear(["3", "came"], ["1", "we"])
    pass(1_064)
    hear(["3", "came"], ["1", "now all"])
    pass(1_446)
    hear(["3", "came"], ["2", "now"], ["1", "all"])
    pass(1_000)
    expect(queue.words().map(({ speaker, text }) => [speaker, text])).toEqual([
      ["3", "came"],
      ["2", " now"],
      ["1", " all"],
    ])
  })
})
