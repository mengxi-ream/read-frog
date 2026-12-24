import type { SubtitlesFragment } from "../../types"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))

const HOSTED_REF = {
  kind: "system" as const,
  providerId: "read-frog-ai:gpt-6.2-sol" as const,
  model: "gpt-6.2-sol",
  modelTier: "advance" as const,
  modelRevision: "advance-r1",
  reasoning: null,
}
const LOCAL_REF = { kind: "local" as const, config: { id: "openai-default" } as never }

/** `chars` characters of text per fragment, one second apart. */
function makeFragments(count: number, chars: number): SubtitlesFragment[] {
  return Array.from({ length: count }, (_, i) => ({
    text: "x".repeat(chars),
    start: i * 1000,
    end: i * 1000 + 999,
  }))
}

/** Echo each input cue back as simplified VTT so the result length is countable. */
function vttEchoingInput(jsonContent: string): string {
  const cues = JSON.parse(jsonContent) as Array<{ s: number; e: number; t: string }>
  return `WEBVTT\n\n${cues.map((c) => `${c.s} --> ${c.e}\n${c.t}`).join("\n\n")}`
}

describe("aiSegmentBlock oversize handling", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.sendMessage.mockImplementation(async (_name: string, data: { jsonContent: string }) =>
      vttEchoingInput(data.jsonContent),
    )
  })

  it("splits an oversized hosted request instead of truncating it", async () => {
    const { aiSegmentBlock } = await import("../ai-segmentation")

    // Comfortably past the 28000-char hosted prompt bound.
    const fragments = makeFragments(40, 2000)
    const result = await aiSegmentBlock(fragments, HOSTED_REF)

    expect(mocks.sendMessage.mock.calls.length).toBeGreaterThan(1)
    for (const [, data] of mocks.sendMessage.mock.calls) {
      expect(data.jsonContent.length).toBeLessThanOrEqual(28000)
    }
    // Splitting must not drop cues — that is the whole reason it is a split and
    // not a truncation.
    expect(result).toHaveLength(fragments.length)
  })

  it("sends an in-budget hosted request as a single call", async () => {
    const { aiSegmentBlock } = await import("../ai-segmentation")

    await aiSegmentBlock(makeFragments(5, 50), HOSTED_REF)

    expect(mocks.sendMessage).toHaveBeenCalledTimes(1)
  })

  it("never splits a local provider, which has no prompt cap", async () => {
    const { aiSegmentBlock } = await import("../ai-segmentation")

    await aiSegmentBlock(makeFragments(40, 2000), LOCAL_REF)

    expect(mocks.sendMessage).toHaveBeenCalledTimes(1)
  })

  it("throws rather than truncating when one fragment alone exceeds the cap", async () => {
    const { aiSegmentBlock } = await import("../ai-segmentation")

    await expect(aiSegmentBlock(makeFragments(1, 40000), HOSTED_REF)).rejects.toThrow(
      /exceeds the hosted segmentation limit/,
    )
  })
})

describe("aiSegmentBlock cue timing", () => {
  const fragments: SubtitlesFragment[] = [
    { text: "we asked", start: 1000, end: 1600 },
    { text: "the engineers", start: 1600, end: 2400 },
    { text: "and they", start: 6000, end: 6500 },
    { text: "said no", start: 6500, end: 7200 },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("starts a cue after a silence when its first word is spoken, not when the model says", async () => {
    // The model starts the second cue at the end of the first, inside the silence.
    mocks.sendMessage.mockResolvedValue(
      "WEBVTT\n\n1000 --> 2400\nWe asked the engineers.\n\n2400 --> 7200\nAnd they said no.",
    )
    const { aiSegmentBlock } = await import("../ai-segmentation")

    const cues = await aiSegmentBlock(fragments, LOCAL_REF)

    expect(cues).toEqual([
      { text: "We asked the engineers.", start: 1000, end: 2400 },
      { text: "And they said no.", start: 6000, end: 7200 },
    ])
  })

  it("cuts a cue the model left too long, each part at the time it is spoken", async () => {
    const words = Array.from({ length: 30 }, (_, index) => `ord${index + 10}`)
    const spoken = words.map((text, i) => ({ text, start: i * 300, end: (i + 1) * 300 }))
    mocks.sendMessage.mockResolvedValue(`WEBVTT\n\n0 --> 20000\n${words.join(" ")}`)
    const { aiSegmentBlock } = await import("../ai-segmentation")

    expect(await aiSegmentBlock(spoken, LOCAL_REF)).toEqual([
      { text: words.slice(0, 15).join(" "), start: 0, end: 4500 },
      { text: words.slice(15).join(" "), start: 4500, end: 9000 },
    ])
  })

  it("still times a cue too long when its parts start together", async () => {
    // Two styled parts of one YouTube event: the first is given no time of its own.
    const part = (name: string) => Array.from({ length: 14 }, (_, i) => name + i).join(" ")
    const parts = [
      { text: part("a"), start: 8000, end: 8000 },
      { text: part("b"), start: 8000, end: 16000 },
    ]
    const whole = `${part("a")} ${part("b")}`
    mocks.sendMessage.mockResolvedValue(
      `WEBVTT\n\n1000 --> 3000\nHello.\n\n3000 --> 16000\n${whole}\n\n16000 --> 17000\nBye.`,
    )
    const { aiSegmentBlock } = await import("../ai-segmentation")

    const cues = await aiSegmentBlock(
      [
        { text: "Hello.", start: 1000, end: 3000 },
        ...parts,
        { text: "Bye.", start: 21000, end: 22000 },
      ],
      LOCAL_REF,
    )

    expect(cues).toEqual([
      { text: "Hello.", start: 1000, end: 3000 },
      { text: whole, start: 8000, end: 16000 },
      { text: "Bye.", start: 21000, end: 22000 },
    ])
  })

  it("keeps the model's times when its cues do not spell out the fragments", async () => {
    mocks.sendMessage.mockResolvedValue(
      "WEBVTT\n\n1000 --> 2400\nWe asked the engineers.\n\n2400 --> 7200\nThey refused.",
    )
    const { aiSegmentBlock } = await import("../ai-segmentation")

    const cues = await aiSegmentBlock(fragments, LOCAL_REF)

    expect(cues.map(({ start, end }) => [start, end])).toEqual([
      [1000, 2400],
      [2400, 7200],
    ])
  })
})

describe("retimeCuesFromFragments", () => {
  it("ends a cue that splits a fragment where the next cue starts", async () => {
    const { retimeCuesFromFragments } = await import("../ai-segmentation")

    const cues = retimeCuesFromFragments(
      [
        { text: "我们问了。", start: 0, end: 0 },
        { text: "工程师说不行。", start: 0, end: 0 },
      ],
      [
        { text: "我们", start: 1000, end: 1500 },
        { text: "问了工程师", start: 1500, end: 2500 },
        { text: "说不行", start: 5000, end: 6000 },
      ],
    )

    expect(cues?.map(({ start, end }) => [start, end])).toEqual([
      [1000, 1500],
      [1500, 6000],
    ])
  })

  it("gives up when a cue leaves fragments out", async () => {
    const { retimeCuesFromFragments } = await import("../ai-segmentation")

    expect(
      retimeCuesFromFragments(
        [{ text: "Hello.", start: 0, end: 500 }],
        [
          { text: "hello", start: 0, end: 500 },
          { text: "world", start: 500, end: 900 },
        ],
      ),
    ).toBeNull()
  })
})
