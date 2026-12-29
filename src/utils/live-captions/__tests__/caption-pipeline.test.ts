import type { CaptionView, TranslateCaptionOptions } from "../caption-pipeline"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createCaptionPipeline } from "../caption-pipeline"

interface Call extends TranslateCaptionOptions {
  text: string
  resolve: (translation: string) => void
  reject: (error: Error) => void
}

function setup(provisional?: boolean) {
  const calls: Call[] = []
  const views: CaptionView[] = []
  const pipeline = createCaptionPipeline({
    provisional,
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

  it("asks again no sooner than 700 ms, and only for the latest text", async () => {
    const t = setup()
    t.say("hello world foo")
    t.calls[0]!.resolve("一")
    await t.wait(100)
    t.say("hello world foo bar")
    t.say("hello world foo bar baz")
    await t.wait(599)
    expect(t.calls).toHaveLength(1)
    await t.wait(1)
    expect(t.calls.map((call) => call.text)).toEqual(["hello world foo", "hello world foo bar baz"])
  })

  it("does not take back what is shown while a longer translation is generated", async () => {
    const t = setup()
    t.say("hello world foo")
    t.calls[0]!.resolve("你好世界")
    await t.wait(700)
    t.say("hello world foo bar")
    await t.wait()
    t.calls[1]!.onPartial!("你")
    expect(t.lines()).toEqual([["f0", "hello world foo bar", "你好世界"]])
    t.calls[1]!.onPartial!("你好世界，酒吧")
    expect(t.lines()).toEqual([["f0", "hello world foo bar", "你好世界，酒吧"]])
  })

  it("stops a request for text that has been reworded", async () => {
    const t = setup()
    t.say("hello world foo")
    t.say("hello there")
    expect(t.calls[0]!.signal.aborted).toBe(true)
    await t.wait(700)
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
    const t = setup(false)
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
    t.calls[0]!.resolve("你好世界")
    await t.wait()
    t.finish("hello world foo")
    expect(t.lines()).toEqual([["c0", "hello world foo", "你好世界"]])
    expect(t.calls).toHaveLength(1)
  })

  it("waits for the whole translation when only some of it had been generated", async () => {
    const t = setup()
    t.say("the mayor will speak tonight")
    t.calls[0]!.onPartial!("市长")
    t.finish("the mayor will speak tonight")
    expect(t.lines()).toEqual([["c0", "the mayor will speak tonight", ""]])
    expect(t.calls[0]!.signal.aborted).toBe(false)
    t.calls[0]!.resolve("市长今晚将发表讲话")
    await t.wait()
    expect(t.lines()).toEqual([["c0", "the mayor will speak tonight", "市长今晚将发表讲话"]])
    expect(t.calls).toHaveLength(1)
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
    await t.wait(700)
    const shown = { source: "hello world foo", translation: "你好世界" }
    t.say("hello world foo bar")
    expect(t.calls[1]!.context.shown).toEqual(shown)
    t.finish("hello world foo bar baz.")
    expect(t.calls[2]!.context.shown).toEqual(shown)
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
})
