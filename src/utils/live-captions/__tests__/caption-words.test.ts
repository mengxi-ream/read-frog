import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createSpokenWords,
  createWordQueue,
  OPENING_MS,
  SETTLE_MS,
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
      /** Gets past the first words, which are shown at once. */
      greet: () => {
        spoken.handleEvent({ kind: "final", text: "Hello." })
        pass(OPENING_MS)
      },
    }
  }

  it("shows the first words of an empty box at once, and corrects them", () => {
    const { text, hear } = speak()
    hear("of the str")
    pass(WORD_INTERVAL_MS * 3)
    expect(text()).toBe("of the str")
    hear("Of the Strongback")
    pass(WORD_INTERVAL_MS * 3)
    expect(text()).toBe("Of the Strongback")
  })

  it("waits until later words have settled, and then leaves them", () => {
    const { text, hear, greet } = speak()
    greet()
    hear("we see")
    pass(SETTLE_MS - 1)
    expect(text()).toBe("Hello.")
    hear("we saw the cl")
    pass(SETTLE_MS - 100)
    // Only "we" has been the same for long enough.
    expect(text()).toBe("Hello. we")
    hear("we saw the clamps")
    pass(SETTLE_MS + WORD_INTERVAL_MS * 4)
    expect(text()).toBe("Hello. we saw the clamps")
  })

  it("does not cut a word that is still growing", () => {
    const { text, hear, greet } = speak()
    greet()
    hear("the strong")
    pass(SETTLE_MS - 10)
    hear("the strongback")
    pass(20)
    expect(text()).toBe("Hello. the")
  })

  it("never takes back what has settled", () => {
    const { text, hear, finish, greet } = speak()
    greet()
    hear("one tue three")
    pass(SETTLE_MS + 200)
    hear("one two three four")
    pass(SETTLE_MS + 200)
    expect(text()).toBe("Hello. one tue three four")
    finish("one two three four five.")
    pass(200)
    expect(text()).toBe("Hello. one tue three four five.")
  })

  it("lets the rest of an utterance out when it is final", () => {
    const { text, hear, finish, greet } = speak()
    greet()
    hear("all of")
    finish("all of it.")
    pass(WORD_INTERVAL_MS * 3)
    expect(text()).toBe("Hello. all of it.")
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
})
