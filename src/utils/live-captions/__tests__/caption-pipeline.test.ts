import type { CaptionView, TranslateCaptionOptions } from "../caption-pipeline"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createCaptionPipeline } from "../caption-pipeline"

interface Call extends TranslateCaptionOptions {
  text: string
  resolve: (translation: string) => void
  reject: (error: Error) => void
}

function setup(isProvisional?: () => boolean) {
  const calls: Call[] = []
  const views: CaptionView[] = []
  const pipeline = createCaptionPipeline({
    isProvisional,
    onView: (view) => views.push(view),
    translate: (text, options) =>
      new Promise((resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new Error("aborted")))
        calls.push({ text, ...options, resolve, reject })
      }),
  })
  return {
    calls,
    views,
    pipeline,
    /** Two partials with the same text, so that all of it is stable. */
    say(text: string) {
      pipeline.handleEvent({ kind: "partial", text })
      pipeline.handleEvent({ kind: "partial", text })
    },
    finish: (text: string) => pipeline.handleEvent({ kind: "final", text }),
    wait: (ms = 0) => vi.advanceTimersByTimeAsync(ms),
    lines: () => views.at(-1)!.lines.map((line) => [line.key, line.text, line.translation]),
  }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe("the sentence being said", () => {
  it("shows its translation as it is generated, from one request", async () => {
    const t = setup()
    t.say("hello world foo")
    expect(t.calls).toHaveLength(1)
    t.calls[0]!.onPartial!("你好")
    expect(t.lines()).toEqual([["f0", "hello world foo", "你好"]])
    t.calls[0]!.resolve("你好世界")
    await t.wait()
    expect(t.lines()).toEqual([["f0", "hello world foo", "你好世界"]])
    expect(t.calls).toHaveLength(1)
  })

  it("does not wait for a second transcript, and leaves out the word still being heard", () => {
    const t = setup()
    t.pipeline.handleEvent({ kind: "partial", text: "hello world fo" })
    expect(t.calls.map((call) => call.text)).toEqual(["hello world"])
  })

  it("asks again no sooner than 400 ms, and only for the latest text", async () => {
    const t = setup()
    t.say("hello world foo")
    await t.wait(100)
    t.say("hello world foo bar")
    t.say("hello world foo bar baz")
    await t.wait(299)
    expect(t.calls).toHaveLength(1)
    await t.wait(1)
    expect(t.calls.map((call) => call.text)).toEqual(["hello world", "hello world foo bar baz"])
  })

  it("does not wait for a slow service, up to three requests at once", async () => {
    const t = setup()
    let text = "hello world"
    for (const word of ["one", "two", "three", "four", "five"]) {
      text += ` ${word}`
      t.say(text)
      await t.wait(400)
    }
    expect(t.calls).toHaveLength(3)
    // The newest is done first: the older ones are of no more use, and may not replace it.
    t.calls[2]!.resolve("一二三")
    await t.wait()
    expect(t.calls.slice(0, 2).every((call) => call.signal.aborted)).toBe(true)
    t.calls[1]!.onPartial!("一二三四五六")
    expect(t.lines()[0]![2]).toBe("一二三")
    expect(t.calls.at(-1)!.text).toBe(text)
  })

  it("does not take back what is shown while a longer translation is generated", async () => {
    const t = setup()
    t.say("hello world foo")
    t.calls[0]!.resolve("你好世界")
    await t.wait(400)
    t.say("hello world foo bar")
    await t.wait()
    t.calls[1]!.onPartial!("你")
    expect(t.lines()).toEqual([["f0", "hello world foo bar", "你好世界"]])
    t.calls[1]!.onPartial!("你好世界，酒吧")
    expect(t.lines()).toEqual([["f0", "hello world foo bar", "你好世界，酒吧"]])
  })

  it("rewords what is shown at most every 2 seconds, and then to the newest", async () => {
    const t = setup()
    t.say("one two three")
    t.calls[0]!.resolve("甲乙")
    await t.wait(400)
    t.say("one two three four")
    t.calls[1]!.resolve("丙丁")
    await t.wait(400)
    t.say("one two three four five")
    t.calls[2]!.resolve("戊己庚")
    await t.wait(1_199)
    expect(t.lines()[0]![2]).toBe("甲乙")
    await t.wait(1)
    expect(t.lines()[0]![2]).toBe("戊己庚")
    expect(t.calls).toHaveLength(3)
  })

  it("adds to what is shown at once, and leaves out the mark at its end", async () => {
    const t = setup()
    t.say("one two three")
    t.calls[0]!.resolve("甲乙。")
    await t.wait(400)
    expect(t.lines()[0]![2]).toBe("甲乙")
    t.say("one two three four")
    t.calls[1]!.resolve("甲乙丙。")
    await t.wait()
    expect(t.lines()[0]![2]).toBe("甲乙丙")
  })

  it("does not wait to reword a sentence that has ended, nor ask for it again", async () => {
    const t = setup()
    t.say("one two three")
    t.calls[0]!.resolve("甲乙")
    await t.wait(400)
    t.say("one two three four")
    t.pipeline.handleEvent({ kind: "partial", text: "one two three four five" })
    t.calls[1]!.resolve("丙丁。")
    await t.wait()
    expect(t.lines()[0]![2]).toBe("甲乙")
    t.finish(t.calls[1]!.text)
    expect(t.lines()).toEqual([["c0", t.calls[1]!.text, "丙丁。"]])
    expect(t.calls).toHaveLength(2)
  })

  it("stops a request for text that has been reworded", async () => {
    const t = setup()
    t.say("hello world foo")
    t.say("hello there")
    expect(t.calls[0]!.signal.aborted).toBe(true)
    await t.wait(400)
    expect(t.calls.at(-1)!.text).toBe("hello there")
  })

  it("asks a failing service less and less", async () => {
    const t = setup()
    t.say("hello world foo")
    t.calls[0]!.reject(new Error("down"))
    await t.wait(1_999)
    expect(t.calls).toHaveLength(1)
    await t.wait(1)
    expect(t.calls).toHaveLength(2)
    t.calls[1]!.reject(new Error("down"))
    await t.wait(3_999)
    expect(t.calls).toHaveLength(2)
    await t.wait(1)
    expect(t.calls).toHaveLength(3)
  })

  it("is not translated until it ends when the viewer turned that off", async () => {
    const t = setup(() => false)
    t.say("hello world foo")
    await t.wait(5_000)
    expect(t.calls).toHaveLength(0)
    t.finish("hello world foo")
    expect(t.calls).toHaveLength(1)
  })
})

describe("a finished sentence", () => {
  it("takes over the finished translation of the same text", async () => {
    const t = setup()
    t.say("hello world foo")
    await t.wait(400)
    t.calls[1]!.resolve("你好世界")
    await t.wait()
    t.finish("hello world foo")
    expect(t.lines()).toEqual([["c0", "hello world foo", "你好世界"]])
    expect(t.views.at(-1)!.lines[0]!.translating).toBe(false)
    expect(t.calls).toHaveLength(2)
  })

  it("goes on with a translation of the same text that is only half generated", async () => {
    const t = setup()
    t.say("the mayor will speak tonight")
    await t.wait(400)
    t.calls[1]!.onPartial!("市长")
    t.finish("the mayor will speak tonight")
    expect(t.lines()).toEqual([["c0", "the mayor will speak tonight", "市长"]])
    expect(t.views.at(-1)!.lines[0]!.translating).toBe(true)
    expect(t.calls[1]!.signal.aborted).toBe(false)
    t.calls[1]!.onPartial!("市长今晚")
    expect(t.lines()[0]![2]).toBe("市长今晚")
    t.calls[1]!.resolve("市长今晚将发表讲话")
    await t.wait()
    expect(t.lines()).toEqual([["c0", "the mayor will speak tonight", "市长今晚将发表讲话"]])
    expect(t.views.at(-1)!.lines[0]!.translating).toBe(false)
    expect(t.calls).toHaveLength(2)
  })

  it("keeps what was shown of it until its own translation is as long", async () => {
    const t = setup()
    t.say("the mayor will speak")
    t.calls[0]!.resolve("市长将")
    await t.wait()
    t.finish("the mayor will speak tonight.")
    expect(t.lines()[0]![2]).toBe("市长将")
    t.calls.at(-1)!.onPartial!("市长")
    expect(t.lines()[0]![2]).toBe("市长将")
    t.calls.at(-1)!.onPartial!("市长今晚")
    expect(t.lines()[0]![2]).toBe("市长今晚")
  })

  it("is asked for once more after a failure", async () => {
    const t = setup()
    t.finish("hello world.")
    t.calls[0]!.reject(new Error("down"))
    await t.wait(1_000)
    t.calls[1]!.resolve("你好，世界。")
    await t.wait()
    expect(t.lines()).toEqual([["c0", "hello world.", "你好，世界。"]])
    expect(t.calls).toHaveLength(2)
  })
})

describe("a service that keeps failing", () => {
  it("is asked only once for each sentence until it works again", async () => {
    const t = setup(() => false)
    t.finish("One is here.")
    t.calls[0]!.reject(new Error("down"))
    await t.wait(1_000)
    t.calls[1]!.reject(new Error("down"))
    await t.wait()

    t.finish("Two is here.")
    t.calls[2]!.reject(new Error("down"))
    await t.wait(5_000)
    expect(t.calls).toHaveLength(3)

    t.finish("Three is here.")
    t.calls[3]!.resolve("三")
    await t.wait()
    t.finish("Four is here.")
    t.calls[4]!.reject(new Error("down"))
    await t.wait(1_000)
    expect(t.calls).toHaveLength(6)
  })
})

describe("the context of a request", () => {
  it("is the last three finished sentences, for both kinds of request", async () => {
    const t = setup()
    for (const text of ["One.", "Two.", "Three.", "Four."]) t.finish(text)
    expect(t.calls.map((call) => call.context.previousSentences)).toEqual([
      [],
      ["One."],
      ["One.", "Two."],
      ["One.", "Two.", "Three."],
    ])
    t.say("and then five")
    expect(t.calls.at(-1)!.context.previousSentences).toEqual(["Two.", "Three.", "Four."])
  })

  it("has the finished translation on screen for the start of the text", async () => {
    const t = setup()
    t.say("hello world foo")
    expect(t.calls[0]!.context.shown).toBeUndefined()
    t.calls[0]!.resolve("你好世界")
    await t.wait(400)
    const shown = { source: "hello world", translation: "你好世界" }
    t.say("hello world foo bar")
    expect(t.calls[1]!.context.shown).toEqual(shown)
    t.finish("hello world foo bar baz.")
    expect(t.calls[2]!.context.shown).toEqual(shown)
  })
})

it("gives the final request the last complete translation while a newer one is half done", async () => {
  const t = setup()
  t.say("the mayor will speak now")
  t.calls[0]!.resolve("市长将讲话")
  await t.wait(400)
  t.say("the mayor will speak tonight at")
  t.calls.at(-1)!.onPartial!("市长将在今晚")
  t.finish("the mayor will speak tonight at eight.")
  expect(t.calls.at(-1)!.context.shown).toEqual({
    source: "the mayor will speak",
    translation: "市长将讲话",
  })
})

describe("reset", () => {
  it("stops every request and lets nothing late into the next session", async () => {
    const t = setup()
    t.finish("old sentence.")
    t.say("old and unfinished")
    t.pipeline.reset()
    expect(t.calls.every((call) => call.signal.aborted)).toBe(true)
    t.finish("new sentence.")
    t.calls[0]!.resolve("旧")
    t.calls[1]!.resolve("旧")
    await t.wait(5_000)
    expect(t.lines()).toEqual([["c0", "new sentence.", ""]])
    expect(t.calls.filter((call) => call.text.startsWith("old"))).toHaveLength(2)
  })

  it("follows the choice to translate unfinished sentences while captions run", async () => {
    let provisional = true
    const t = setup(() => provisional)
    t.say("We are going to the river today because")
    t.calls[0]!.resolve("我们今天去河边")
    await t.wait()
    expect(t.lines().at(-1)![2]).toBe("我们今天去河边")

    provisional = false
    t.say("We are going to the river today because the weather is")
    await t.wait(2_000)
    expect(t.calls).toHaveLength(1)
    expect(t.lines().at(-1)![2]).toBe("")
  })
})
