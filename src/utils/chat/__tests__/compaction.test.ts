import type { ModelMessage } from "ai"
import { describe, expect, it, vi } from "vitest"
import {
  buildSummaryRequest,
  compactContext,
  compactWithSummary,
  dropOldestTurns,
  fitStep,
  hasTurns,
  holdsEveryTurn,
  splitOpenTurn,
  SUMMARY_INSTRUCTION,
} from "../compaction"

const SIGNATURE = { anthropic: { signature: "sig" } }

const user = (text: string): ModelMessage => ({ role: "user", content: [{ type: "text", text }] })

const answer = (text: string): ModelMessage => ({
  role: "assistant",
  content: [
    { type: "reasoning", text: "thinking", providerOptions: SIGNATURE },
    { type: "text", text },
  ],
})

const toolStep = (id: string, result: string): ModelMessage[] => [
  {
    role: "assistant",
    content: [
      { type: "reasoning", text: "thinking", providerOptions: SIGNATURE },
      { type: "tool-call", toolCallId: id, toolName: "read_page", input: {} },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: id,
        toolName: "read_page",
        output: { type: "text", value: result },
      },
    ],
  },
]

/** A turn that read the page: question, tool call, result, answer. */
const turn = (name: string, result = "page"): ModelMessage[] => [
  user(`question ${name}`),
  ...toolStep(`call_${name}`, result),
  answer(`answer ${name}`),
]

const textOf = (message: ModelMessage | undefined): string =>
  typeof message?.content === "string"
    ? message.content
    : (message?.content ?? [])
        .map((part) => ("text" in part && typeof part.text === "string" ? part.text : ""))
        .join("")

const chars = (messages: readonly ModelMessage[]) => JSON.stringify(messages).length
/** How full, with `limit` characters of JSON as all a step may carry. */
const usedOf = (limit: number) => (messages: readonly ModelMessage[]) => chars(messages) / limit

describe("splitOpenTurn", () => {
  it("separates the turns that are over from the question waiting for its answer", () => {
    const context = [...turn("1"), ...turn("2"), user("question 3")]
    const { settled, open } = splitOpenTurn(context)
    expect(settled).toEqual(context.slice(0, 8))
    expect(open).toEqual([user("question 3")])
  })

  it("keeps the steps an open turn has finished with it", () => {
    const context = [...turn("1"), user("question 2"), ...toolStep("call_2", "page")]
    expect(splitOpenTurn(context).open).toEqual(context.slice(4))
  })

  it("does not take a summary for a turn", () => {
    const summary = compactWithSummary(turn("1"), "what was said")[0]!
    expect(hasTurns([summary])).toBe(false)
    expect(splitOpenTurn([summary, user("question 2")])).toEqual({
      settled: [summary],
      open: [user("question 2")],
    })
  })
})

describe("compactWithSummary", () => {
  const context = [...turn("1"), ...turn("2"), ...turn("3", "r".repeat(5_000))]
  const compacted = compactWithSummary(context, "  The user asked about frogs.  ")

  it("starts with the summary, as a user message", () => {
    expect(compacted[0]!.role).toBe("user")
    expect(textOf(compacted[0])).toBe(
      "[Summary of the conversation so far]\nThe user asked about frogs.",
    )
  })

  it("keeps the last two turns and drops the ones before", () => {
    expect(compacted.filter((message) => message.role === "user").map(textOf)).toEqual([
      "[Summary of the conversation so far]\nThe user asked about frogs.",
      "question 2",
      "question 3",
    ])
    expect(JSON.stringify(compacted)).not.toContain("answer 1")
    expect(JSON.stringify(compacted)).toContain("answer 3")
  })

  // The turns kept come after other messages than they were written after: a
  // thinking block Claude wrote there is refused as bound to another conversation.
  it("leaves no reasoning and no providerOptions in what it keeps", () => {
    expect(JSON.stringify(compacted)).not.toContain("reasoning")
    expect(JSON.stringify(compacted)).not.toContain("providerOptions")
  })

  it("cuts the tool results of the turns it keeps", () => {
    const result = compacted
      .flatMap((message) => (message.role === "tool" ? message.content : []))
      .map((part) => (part.type === "tool-result" ? JSON.stringify(part.output).length : 0))
    expect(Math.max(...result)).toBeLessThan(2_300)
  })

  // A Chinese character is a token, three of English are: a kept result in
  // Chinese that kept as many characters would weigh three times as much.
  it("cuts a Chinese result of a kept turn to the tokens it cuts an English one to", () => {
    const kept = compactWithSummary(
      [...turn("1"), ...turn("2", "蛙".repeat(9_000))],
      "The user asked about frogs.",
    )
    expect(JSON.stringify(kept).match(/蛙/g)).toHaveLength(650)
  })
})

describe("dropOldestTurns", () => {
  it("drops as many of the oldest turns as it takes, and says that messages are missing", () => {
    const context = [...turn("1"), ...turn("2"), ...turn("3")]
    const limit = chars(turn("3")) * 2.5
    const dropped = dropOldestTurns(context, (messages) => chars(messages) <= limit)
    expect(textOf(dropped[0])).toContain("earliest messages of this conversation were removed")
    expect(
      dropped
        .filter((message) => message.role === "user")
        .map(textOf)
        .slice(1),
    ).toEqual(["question 2", "question 3"])
  })

  it("keeps a summary from an earlier compaction in place of the note", () => {
    const context = [...compactWithSummary(turn("0"), "earlier"), ...turn("1"), ...turn("2")]
    const dropped = dropOldestTurns(context, () => false)
    expect(textOf(dropped[0])).toBe("[Summary of the conversation so far]\nearlier")
    expect(dropped.slice(1).map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
    ])
    expect(textOf(dropped[1])).toBe("question 2")
  })

  it("always keeps the last turn, even when that does not fit", () => {
    const dropped = dropOldestTurns([...turn("1"), ...turn("2")], () => false)
    expect(textOf(dropped.at(-1))).toBe("answer 2")
    expect(textOf(dropped[1])).toBe("question 2")
  })

  it("adds no note to a conversation with a single turn", () => {
    const dropped = dropOldestTurns(turn("1"), () => false)
    expect(textOf(dropped[0])).toBe("question 1")
  })
})

describe("compactContext", () => {
  const context = [...turn("1"), ...turn("2"), ...turn("3"), ...turn("4")]

  it("asks for the summary at the end of the conversation as it stands", async () => {
    const summarize = vi.fn<(request: ModelMessage[]) => Promise<string>>(async () => "summary")
    await compactContext(context, { summarize, used: usedOf(1_000_000) })
    const [request] = summarize.mock.calls[0] as unknown as [ModelMessage[]]
    // Everything before the request is what was sent before, to the letter:
    // a provider's prompt cache serves it only then.
    expect(request.slice(0, -1)).toEqual(context)
    expect(textOf(request.at(-1))).toBe(SUMMARY_INSTRUCTION)
    expect(buildSummaryRequest(context)).toEqual(request)
  })

  it("goes on with the summary and the last two turns", async () => {
    const result = await compactContext(context, {
      summarize: async () => "summary",
      used: usedOf(1_000_000),
    })
    expect(result.kind).toBe("summary")
    expect(result.summary).toBe("summary")
    expect(result.context.filter((message) => message.role === "user").map(textOf)).toEqual([
      "[Summary of the conversation so far]\nsummary",
      "question 3",
      "question 4",
    ])
  })

  it.each([
    ["fails", async () => Promise.reject(new Error("rate limited"))],
    ["writes nothing", async () => "  "],
  ])("drops the oldest turns without a summary when the model %s", async (_case, summarize) => {
    const limit = chars(context)
    const result = await compactContext(context, { summarize, used: usedOf(limit) })
    expect(result.kind).toBe("trimmed")
    expect(result.summary).toBeUndefined()
    expect(textOf(result.context[0])).toContain(
      "earliest messages of this conversation were removed",
    )
    expect(textOf(result.context.at(-1))).toBe("answer 4")
    expect(JSON.stringify(result.context)).not.toContain("reasoning")
    expect(usedOf(limit)(result.context)).toBeLessThanOrEqual(0.5)
  })

  // A step refused in the middle of a turn that has read a lot: the turn is
  // no part of the request for the summary, so it must not make the request
  // seem too long and have turns cut out of it before the model sums them up.
  it("sends the whole conversation to be summarized, however much the open turn holds", async () => {
    const open = [user("question 5"), ...toolStep("call_5", "p".repeat(40_000))]
    const limit = chars(context) + chars(open)
    const summarize = vi.fn<(request: ModelMessage[]) => Promise<string>>(async () => "summary")
    const result = await compactContext(context, { summarize, used: usedOf(limit), open })

    const [request] = summarize.mock.calls[0] as unknown as [ModelMessage[]]
    expect(request.slice(0, -1)).toEqual(context)
    // The open turn counts toward what is kept. It takes more than half by
    // itself, so the turns before it go down to the summary and the last one.
    expect(usedOf(limit)([...result.context, ...open])).toBeGreaterThan(0.5)
    expect(result.context.filter((message) => message.role === "user").map(textOf)).toEqual([
      "[Summary of the conversation so far]\nsummary",
      "question 4",
    ])
  })

  // A conversation moved to a model with less room, or to a limit its provider
  // turned out to have: the request for the summary cannot carry every turn.
  it("says that the summary was written without the oldest turns when its request could not carry them", async () => {
    const summarize = vi.fn<(request: ModelMessage[]) => Promise<string>>(async () => "summary")
    const result = await compactContext(context, {
      summarize,
      used: usedOf(chars(context) * 0.7),
    })

    const [request] = summarize.mock.calls[0] as unknown as [ModelMessage[]]
    expect(textOf(request[0])).toContain("earliest messages of this conversation were removed")
    expect(JSON.stringify(request)).not.toContain("question 1")
    expect(JSON.stringify(request)).toContain("question 4")
    expect(result).toMatchObject({ kind: "summary", summary: "summary", droppedTurns: true })
  })

  it("says no such thing of a summary written of every turn, with their tool results cut or not", async () => {
    const whole = await compactContext(context, {
      summarize: async () => "summary",
      used: usedOf(1_000_000),
    })
    expect(whole.droppedTurns).toBeUndefined()

    // Past what a step may carry until the results are cut, and every turn still in it.
    const read = [...turn("1", "p".repeat(9_000)), ...turn("2", "p".repeat(9_000)), ...turn("3")]
    const summarize = vi.fn<(request: ModelMessage[]) => Promise<string>>(async () => "summary")
    const cut = await compactContext(read, { summarize, used: usedOf(chars(read) * 0.9) })
    const [request] = summarize.mock.calls[0] as unknown as [ModelMessage[]]
    expect(JSON.stringify(request)).toContain("question 1")
    expect(JSON.stringify(request)).toContain("cut to save space")
    expect(cut.droppedTurns).toBeUndefined()
  })

  // The first turn did not fit the request beside the page the second had
  // read, and stays in the conversation as it was said once that page is cut.
  it("does not count as dropped a turn its request left out that is kept as it was said", async () => {
    const read = [user("question 1"), answer("long ".repeat(600)), ...turn("2", "p".repeat(30_000))]
    const summarize = vi.fn<(request: ModelMessage[]) => Promise<string>>(async () => "summary")
    const result = await compactContext(read, { summarize, used: usedOf(chars(read) + 500) })

    const [request] = summarize.mock.calls[0] as unknown as [ModelMessage[]]
    expect(JSON.stringify(request)).not.toContain("question 1")
    expect(result.context.filter((message) => message.role === "user").map(textOf)).toEqual([
      "[Summary of the conversation so far]\nsummary",
      "question 1",
      "question 2",
    ])
    expect(result.droppedTurns).toBeUndefined()
  })

  it("drops turns after the summary too when two turns are still too much", async () => {
    const big = [...turn("1"), ...turn("2"), ...turn("3"), ...turn("4")].map((message) =>
      message.role === "assistant" ? { ...message, content: "long ".repeat(400) } : message,
    ) as ModelMessage[]
    const limit = chars(big) / 2
    const result = await compactContext(big, {
      summarize: async () => "summary",
      used: usedOf(limit),
    })
    expect(result.kind).toBe("summary")
    expect(result.context.filter((message) => message.role === "user").map(textOf)).toEqual([
      "[Summary of the conversation so far]\nsummary",
      "question 4",
    ])
  })
})

describe("holdsEveryTurn", () => {
  const context = [...turn("1"), ...turn("2"), user("question 3")]

  it("is so of a conversation as it was said", () => {
    expect(holdsEveryTurn(context, 3)).toBe(true)
  })

  it("is not so once turns were dropped, with a summary of them or without", () => {
    expect(
      holdsEveryTurn(
        dropOldestTurns(context, () => false),
        3,
      ),
    ).toBe(false)
    const summarized = [...compactWithSummary([...context, answer("answer 3")], "summary")]
    expect(holdsEveryTurn(summarized, 3)).toBe(false)
  })

  it("is not so once a tool result was cut short", () => {
    const read = [...turn("1", "p".repeat(9_000)), user("question 2")]
    expect(holdsEveryTurn(read, 2)).toBe(true)
    expect(holdsEveryTurn(fitStep(read, usedOf(chars(read) * 0.9)), 2)).toBe(false)
  })

  // A summary written of two turns keeps both as they were said, beside it.
  it("is so of a conversation that has a summary and still every turn", () => {
    const summarized = compactWithSummary([...turn("1"), ...turn("2")], "summary")
    expect(holdsEveryTurn(summarized, 2)).toBe(true)
  })
})

describe("fitStep", () => {
  it("returns the very same messages when they fit", () => {
    const messages = turn("1")
    expect(fitStep(messages, usedOf(1_000_000))).toBe(messages)
  })

  it("cuts the results the model has read before the ones it has not", () => {
    const messages = [
      user("read it all"),
      ...toolStep("call_1", "a".repeat(6_000)),
      ...toolStep("call_2", "b".repeat(6_000)),
      ...toolStep("call_3", "c".repeat(6_000)),
    ]
    const fitted = fitStep(messages, usedOf(16_000))
    const results = fitted
      .flatMap((message) => (message.role === "tool" ? message.content : []))
      .map((part) => (part.type === "tool-result" ? JSON.stringify(part.output) : ""))
    expect(results[0]!.length).toBeLessThan(2_300)
    expect(results[1]!.length).toBeLessThan(2_300)
    expect(results[2]).toContain("c".repeat(6_000))
    // The messages were changed, so what a provider tied to them goes.
    expect(JSON.stringify(fitted)).not.toContain("reasoning")
    expect(JSON.stringify(fitted)).not.toContain("providerOptions")
  })

  it("drops the oldest turns when cutting results is not enough", () => {
    const messages = [...turn("1"), ...turn("2"), user("question 3"), ...toolStep("call_3", "page")]
    const fitted = fitStep(messages, usedOf(chars(messages) * 0.6))
    expect(textOf(fitted[0])).toContain("earliest messages of this conversation were removed")
    expect(fitted.filter((message) => message.role === "user").map(textOf)).toContain("question 3")
    expect(JSON.stringify(fitted)).not.toContain("question 1")
  })

  it("cuts the newest results as the last resort", () => {
    const messages = [user("read"), ...toolStep("call_1", "a".repeat(20_000))]
    const fitted = fitStep(messages, usedOf(4_000))
    expect(chars(fitted)).toBeLessThan(4_000)
  })

  // Ten parts of a page asked for at once: each keeps what the room allows,
  // not the little an earlier result is cut to.
  it("leaves the results of one step that are too much together as long as fits, each the same", () => {
    const parts = Array.from({ length: 10 }, (_, index) => "abcdefghij"[index]!.repeat(12_000))
    const messages: ModelMessage[] = [
      user("read all ten parts"),
      {
        role: "assistant",
        content: parts.map((_, index) => ({
          type: "tool-call",
          toolCallId: `call_${index}`,
          toolName: "read_page",
          input: { part: index + 1 },
        })),
      },
      {
        role: "tool",
        content: parts.map((part, index) => ({
          type: "tool-result",
          toolCallId: `call_${index}`,
          toolName: "read_page",
          output: { type: "text", value: part },
        })),
      },
    ]
    const limit = 90_000
    const fitted = fitStep(messages, usedOf(limit))
    const lengths = fitted
      .flatMap((message) => (message.role === "tool" ? message.content : []))
      .map((part) => (part.type === "tool-result" ? JSON.stringify(part.output).length : 0))

    expect(chars(fitted)).toBeLessThanOrEqual(limit * 0.92)
    expect(new Set(lengths).size).toBe(1)
    // Close to an equal share of the room, far above the 2,000 an earlier result gets.
    expect(lengths[0]).toBeGreaterThan(7_500)
    expect(JSON.stringify(fitted)).toContain("Run the tool again if you need the rest")
  })

  it("cuts to the shortest it goes when not even that fits", () => {
    const messages = [user("read"), ...toolStep("call_1", "a".repeat(20_000))]
    const fitted = fitStep(messages, usedOf(300))
    const [result] = fitted.flatMap((message) => (message.role === "tool" ? message.content : []))
    expect(JSON.stringify(result).length).toBeLessThan(700)
  })
})
