import type { CaptionLine, CaptionView, TranslateOptions } from "../caption-pipeline"
import { describe, expect, it } from "vitest"
import { createTwoLayerPipeline } from "../caption-pipeline"

// Streaming + abort behaviour of the two-layer tentative request. stableAfter: 1 makes
// the first partial's whole tail stable at once, and no throttle dispatches it immediately,
// so each step here maps to one deterministic request we resolve or let the pipeline abort.
interface Call {
  text: string
  signal?: AbortSignal
  onPartial?: (partial: string) => void
  resolve: (translation: string) => void
}

function setup() {
  const calls: Call[] = []
  const views: CaptionView[] = []
  const outcomes: string[] = []
  const translate = (text: string, options?: TranslateOptions) =>
    new Promise<string>((resolve, reject) => {
      options?.signal?.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      )
      calls.push({ text, signal: options?.signal, onPartial: options?.onPartial, resolve })
    })
  const pipeline = createTwoLayerPipeline({
    translate,
    onView: (view) => views.push(view),
    stableAfter: 1,
    maxCommitChars: 160,
    onTentativeOutcome: (outcome) => outcomes.push(outcome),
  })
  const partial = (text: string) => pipeline.handleEvent({ kind: "partial", text })
  const final = (text: string) => pipeline.handleEvent({ kind: "final", text })
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }
  const formingTranslation = (): string | undefined => {
    const line: CaptionLine | undefined = views.at(-1)?.lines.at(-1)
    return line?.translation
  }
  return { calls, outcomes, partial, final, flush, formingTranslation }
}

describe("createTwoLayerPipeline streaming", () => {
  it("shows streamed partials on the forming line as one request", async () => {
    const t = setup()
    t.partial("hello world foo")
    await t.flush()
    expect(t.calls).toHaveLength(1)
    expect(typeof t.calls[0]!.onPartial).toBe("function")

    t.calls[0]!.onPartial!("你好")
    await t.flush()
    expect(t.formingTranslation()).toBe("你好")

    t.calls[0]!.onPartial!("你好世界")
    await t.flush()
    expect(t.formingTranslation()).toBe("你好世界")

    t.calls[0]!.resolve("你好世界朋友")
    await t.flush()
    expect(t.formingTranslation()).toBe("你好世界朋友")
    // One request, one "used": the partials never got their own request or outcome.
    expect(t.outcomes).toEqual(["used"])
  })

  it("works with a translator that returns in one shot, no partials", async () => {
    const t = setup()
    t.partial("hello world foo")
    await t.flush()
    t.calls[0]!.resolve("整句译文")
    await t.flush()
    expect(t.formingTranslation()).toBe("整句译文")
    expect(t.outcomes).toEqual(["used"])
  })

  it("keeps an in-flight request whose tail is still a prefix of the forming line", async () => {
    const t = setup()
    t.partial("hello world foo")
    await t.flush()
    const call = t.calls[0]!
    expect(call.signal!.aborted).toBe(false)

    t.partial("hello world foo bar") // grows, still a prefix
    await t.flush()
    expect(call.signal!.aborted).toBe(false)
  })

  it("aborts the in-flight request when a commit supersedes its tail", async () => {
    const t = setup()
    t.partial("hello world foo")
    await t.flush()
    const call = t.calls[0]!

    t.final("hello world foo.") // commits, forming empties: the tail can never be shown
    await t.flush()
    expect(call.signal!.aborted).toBe(true)
    expect(t.outcomes).toContain("discarded")
  })

  it("aborts the in-flight request when the tail is rewritten off its prefix", async () => {
    const t = setup()
    t.partial("hello world foo")
    await t.flush()
    const call = t.calls[0]!

    t.partial("hello world zzz") // rewrite: no longer a prefix
    await t.flush()
    expect(call.signal!.aborted).toBe(true)
    expect(t.outcomes).toContain("discarded")
  })
})
