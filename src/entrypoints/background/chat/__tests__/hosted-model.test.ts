import type { HostedModelRequest } from "../../background-stream"
import type { LanguageModelV4 } from "../hosted-model"
import { HOSTED_AI_CHAT_MAX_CHARS, HOSTED_AI_CHAT_MAX_TOOLS } from "@read-frog/api-contract"
import { dynamicTool, isStepCount, jsonSchema, streamText } from "ai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatAnswerCutOffError, ChatContextOverflowError } from "@/utils/chat/recovery"
import { getBuiltInAiRequestId } from "@/utils/hosted-ai/request-id"
import { BackgroundStreamError } from "../../background-stream"
import { createHostedChatModel } from "../hosted-model"

type CallOptions = Parameters<LanguageModelV4["doStream"]>[0]
type Prompt = CallOptions["prompt"]

const mocks = vi.hoisted(() => ({
  streamStep: vi.fn<(...args: any[]) => any>(),
  isAnalyticsEnabled: vi.fn<() => Promise<boolean>>(async () => false),
}))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: { hostedAi: { chat: { streamStep: mocks.streamStep } } },
}))

vi.mock("@/utils/orpc/client-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/orpc/client-context")>()),
  isAnalyticsEnabled: mocks.isAnalyticsEnabled,
}))

const REQUEST: HostedModelRequest = {
  fields: { model: "claude-haiku-5-5", modelTier: "normal", reasoning: "low" },
  errorContext: { model: "claude-haiku-5-5", models: null, feature: "chat" },
}

const USAGE = {
  inputTokens: { total: 120, noCache: 20, cacheRead: 100, cacheWrite: 0 },
  outputTokens: { total: 30, text: 20, reasoning: 10 },
}

const SIGNATURE = { anthropic: { signature: "sig-1" } }

const PROMPT: Prompt = [
  { role: "system", content: "You are a reading assistant." },
  { role: "user", content: [{ type: "text", text: "Which frog is the largest?" }] },
  {
    role: "assistant",
    content: [
      { type: "reasoning", text: "I should read the page.", providerOptions: SIGNATURE },
      { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: { part: 1 } },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "call_1",
        toolName: "read_page",
        output: { type: "text", value: "The goliath frog." },
      },
    ],
  },
]

const TOOLS: CallOptions["tools"] = [
  {
    type: "function",
    name: "read_page",
    description: "Read the page.",
    inputSchema: { type: "object", properties: { part: { type: "integer" } } },
  },
]

function model() {
  return createHostedChatModel({
    providerId: "read-frog-ai:claude-haiku-5-5",
    request: REQUEST,
    conversationId: "chat-1",
  })
}

async function* parts(...values: unknown[]) {
  yield* values
}

async function readAll<T>(stream: ReadableStream<T>): Promise<T[]> {
  const read: T[] = []
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return read
    read.push(value)
  }
}

function call(overrides: Partial<CallOptions> = {}): CallOptions {
  return { prompt: PROMPT, tools: TOOLS, ...overrides }
}

beforeEach(() => {
  mocks.streamStep.mockReset()
  mocks.isAnalyticsEnabled.mockResolvedValue(false)
})

describe("createHostedChatModel", () => {
  it("sends a step the prompt as it is, with what the provider attached to its answers", async () => {
    mocks.streamStep.mockResolvedValue(parts())
    await model().doStream(call())

    const [input, options] = mocks.streamStep.mock.calls[0]!
    expect(input).toEqual({
      model: "claude-haiku-5-5",
      modelTier: "normal",
      reasoning: "low",
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      conversationId: "chat-1",
      messages: PROMPT,
      tools: [
        {
          type: "function",
          name: "read_page",
          description: "Read the page.",
          inputSchema: { type: "object", properties: { part: { type: "integer" } } },
        },
      ],
    })
    expect(options).toEqual({ signal: undefined })
  })

  it("gives each step an id of its own and the conversation's id to all of them", async () => {
    mocks.streamStep.mockImplementation(async () => parts())
    const hosted = model()
    await hosted.doStream(call())
    await hosted.doStream(call())
    const [first, second] = mocks.streamStep.mock.calls.map(([input]) => input)
    expect(first.requestId).not.toBe(second.requestId)
    expect(first.conversationId).toBe("chat-1")
    expect(second.conversationId).toBe("chat-1")
  })

  it("names the extension's version only while analytics is on", async () => {
    mocks.streamStep.mockImplementation(async () => parts())
    await model().doStream(call())
    expect(mocks.streamStep.mock.calls[0]![0]).not.toHaveProperty("diagnostics")

    mocks.isAnalyticsEnabled.mockResolvedValue(true)
    await model().doStream(call())
    expect(mocks.streamStep.mock.calls[1]![0].diagnostics).toMatchObject({
      clientVersion: expect.any(String),
    })
  })

  it("streams the step's answer as the AI SDK reads it", async () => {
    mocks.streamStep.mockResolvedValue(
      parts(
        { type: "reasoning-start", id: "r1" },
        { type: "reasoning-delta", id: "r1", delta: "Hm." },
        { type: "reasoning-end", id: "r1", providerMetadata: SIGNATURE },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "The goliath frog." },
        { type: "text-end", id: "t1" },
        { type: "tool-call", toolCallId: "call_2", toolName: "read_page", input: '{"part":2}' },
        { type: "a-part-of-a-later-server" },
        {
          type: "finish",
          finishReason: { unified: "tool-calls", raw: "tool_use" },
          usage: USAGE,
          providerMetadata: { anthropic: { cacheCreationInputTokens: 0 } },
        },
      ),
    )
    const { stream } = await model().doStream(call())
    const read = await readAll(stream)

    expect(read.map((part) => part.type)).toEqual([
      "stream-start",
      "reasoning-start",
      "reasoning-delta",
      "reasoning-end",
      "text-start",
      "text-delta",
      "text-end",
      "tool-call",
      "finish",
    ])
    expect(read[3]).toEqual({ type: "reasoning-end", id: "r1", providerMetadata: SIGNATURE })
    expect(read.at(-1)).toEqual({
      type: "finish",
      finishReason: { unified: "tool-calls", raw: "tool_use" },
      usage: USAGE,
      providerMetadata: { anthropic: { cacheCreationInputTokens: 0 } },
    })
  })

  // The AI SDK answers a call to a tool that is not there with an error for the
  // model to read, and keeps both in the conversation under the model's name.
  // A step is refused for such a name, and every step after it would be.
  for (const [what, called, sent] of [
    ["with a namespace before it", "functions.read_page", "functions_read_page"],
    ["that is a wrapper of the model's own", "multi_tool_use.parallel", "multi_tool_use_parallel"],
    ["with a space in it", "read page", "read_page"],
    ["longer than a step takes", "x".repeat(70), "x".repeat(64)],
    ["with no name at all", "", "_"],
  ] as const) {
    it(`sends on a call the model made to a tool ${what}, under a name a step may carry`, async () => {
      mocks.streamStep.mockResolvedValue(parts())
      const refusal = `Model tried to call unavailable tool '${called}'. Available tools: read_page.`
      const prompt: Prompt = [
        ...PROMPT,
        {
          role: "assistant",
          content: [{ type: "tool-call", toolCallId: "call_2", toolName: called, input: {} }],
        },
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "call_2",
              toolName: called,
              output: { type: "error-text", value: refusal },
            },
          ],
        },
      ]
      await model().doStream(call({ prompt }))

      const { messages } = mocks.streamStep.mock.calls[0]![0]
      expect(messages.slice(0, PROMPT.length)).toEqual(PROMPT)
      expect(messages.at(-2).content).toEqual([
        { type: "tool-call", toolCallId: "call_2", toolName: sent, input: {} },
      ])
      // What the model reads of the call still says the name it used.
      expect(messages.at(-1).content).toEqual([
        {
          type: "tool-result",
          toolCallId: "call_2",
          toolName: sent,
          output: { type: "error-text", value: refusal },
        },
      ])
    })
  }

  it("goes on with a turn in which the model called a tool that is not there", async () => {
    mocks.streamStep
      .mockResolvedValueOnce(
        parts(
          { type: "tool-call", toolCallId: "call_1", toolName: "functions.read_page", input: "{}" },
          {
            type: "finish",
            finishReason: { unified: "tool-calls", raw: "tool_calls" },
            usage: USAGE,
          },
        ),
      )
      .mockResolvedValueOnce(
        parts(
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: "The goliath frog." },
          { type: "text-end", id: "t1" },
          { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: USAGE },
        ),
      )
    const result = streamText({
      model: model(),
      messages: [{ role: "user", content: "Which frog is the largest?" }],
      tools: {
        read_page: dynamicTool({
          description: "Read the page.",
          inputSchema: jsonSchema({ type: "object" }),
          execute: async () => "The goliath frog.",
        }),
      },
      stopWhen: isStepCount(3),
      onError: () => {},
    })

    expect(await result.text).toBe("The goliath frog.")
    const { messages } = mocks.streamStep.mock.calls[1]![0]
    expect(messages.at(-2).content).toEqual([
      { type: "tool-call", toolCallId: "call_1", toolName: "functions_read_page", input: {} },
    ])
    expect(messages.at(-1).content).toEqual([
      {
        type: "tool-result",
        toolCallId: "call_1",
        toolName: "functions_read_page",
        output: { type: "error-text", value: expect.stringContaining("functions.read_page") },
      },
    ])
  })

  it("stops reading the server when the stream is cancelled", async () => {
    const returned = vi.fn<() => Promise<IteratorReturnResult<undefined>>>(async () => ({
      done: true,
      value: undefined,
    }))
    mocks.streamStep.mockResolvedValue({
      [Symbol.asyncIterator]: () => ({
        next: async () => new Promise<never>(() => {}),
        return: returned,
      }),
    })
    const { stream } = await model().doStream(call())
    await stream.cancel()
    expect(returned).toHaveBeenCalledTimes(1)
  })

  describe("a step the server would refuse", () => {
    it("is told apart as too long, and never sent, when the conversation is over a limit", async () => {
      const tooLong: Prompt = [
        ...PROMPT,
        { role: "user", content: [{ type: "text", text: "x".repeat(HOSTED_AI_CHAT_MAX_CHARS) }] },
      ]
      await expect(model().doStream(call({ prompt: tooLong }))).rejects.toBeInstanceOf(
        ChatContextOverflowError,
      )

      const tooMany: Prompt = Array.from({ length: 201 }, () => PROMPT[1]!)
      await expect(model().doStream(call({ prompt: tooMany }))).rejects.toBeInstanceOf(
        ChatContextOverflowError,
      )
      expect(mocks.streamStep).not.toHaveBeenCalled()
    })

    // Compacting the conversation would not help: the tools are the same after it.
    it("is not taken for a long conversation when its tools are too many", async () => {
      const tools = Array.from({ length: HOSTED_AI_CHAT_MAX_TOOLS + 1 }, (_, index) => ({
        ...TOOLS[0]!,
        name: `tool_${index}`,
      }))
      const refusal = await model()
        .doStream(call({ tools }))
        .then(
          () => undefined,
          (error: unknown) => error,
        )
      expect(refusal).toBeInstanceOf(BackgroundStreamError)
      expect(refusal).not.toBeInstanceOf(ChatContextOverflowError)
    })

    it("is refused here when it carries a file, which a step cannot", async () => {
      const withFile = [
        {
          role: "user",
          content: [{ type: "file", mediaType: "image/png", data: { type: "data", data: "AAAA" } }],
        },
      ] as unknown as Prompt
      await expect(model().doStream(call({ prompt: withFile }))).rejects.toThrow(
        /cannot send a file/,
      )
    })
  })

  describe("a step that fails", () => {
    const failed = async (run: PromiseLike<unknown>) =>
      await run.then(
        () => undefined,
        (error: unknown) => error,
      )

    it("turns the server's refusal into the error the panel shows, with what to do about it", async () => {
      mocks.streamStep.mockRejectedValue(
        Object.assign(new Error("Quota exhausted"), { code: "HOSTED_AI_QUOTA_EXHAUSTED" }),
      )
      const refusal = await failed(model().doStream(call()))
      expect(refusal).toBeInstanceOf(BackgroundStreamError)
      expect((refusal as BackgroundStreamError).code).toBe("HOSTED_AI_QUOTA_EXHAUSTED")
      expect((refusal as BackgroundStreamError).action).toBeDefined()
      // A refusal says what to do; there is nothing to report, so no id to quote.
      expect(getBuiltInAiRequestId(refusal)).toBeUndefined()
    })

    it("tags any other failure with the step's id, for the user to quote", async () => {
      mocks.streamStep.mockRejectedValue(
        Object.assign(new Error("Internal server error"), { code: "INTERNAL_SERVER_ERROR" }),
      )
      const failure = await failed(model().doStream(call()))
      expect(getBuiltInAiRequestId(failure)).toBe(mocks.streamStep.mock.calls[0]![0].requestId)
    })

    it("does the same for a failure in the middle of the answer", async () => {
      mocks.streamStep.mockResolvedValue(
        (async function* () {
          yield { type: "text-start", id: "t1" }
          throw Object.assign(new Error("Internal server error"), { code: "INTERNAL_SERVER_ERROR" })
        })(),
      )
      const { stream } = await model().doStream(call())
      const failure = await failed(readAll(stream))
      expect(failure).toBeInstanceOf(Error)
      expect(getBuiltInAiRequestId(failure)).toBe(mocks.streamStep.mock.calls[0]![0].requestId)
    })

    // The server ends the stream once the step is settled, after the finish.
    // What fails in between (the step's usage not recorded, the connection
    // dropping) fails the step: with its tools already run, the note one saved
    // is saved again when the user tries again.
    it("runs no tool of a step that fails after its finish", async () => {
      mocks.streamStep.mockResolvedValue(
        (async function* () {
          yield { type: "tool-call", toolCallId: "call_1", toolName: "create_notes", input: "{}" }
          yield {
            type: "finish",
            finishReason: { unified: "tool-calls", raw: "tool_use" },
            usage: USAGE,
          }
          throw Object.assign(new Error("Internal server error"), { code: "INTERNAL_SERVER_ERROR" })
        })(),
      )
      const execute = vi.fn<() => Promise<string>>(async () => "Saved.")
      const result = streamText({
        model: model(),
        messages: [{ role: "user", content: "Save this word." }],
        tools: {
          create_notes: dynamicTool({
            description: "Save notes.",
            inputSchema: jsonSchema({ type: "object" }),
            execute,
          }),
        },
        stopWhen: isStepCount(3),
        onError: () => {},
      })
      const failure = await failed(readAll(result.stream))

      expect(execute).not.toHaveBeenCalled()
      expect(mocks.streamStep).toHaveBeenCalledTimes(1)
      expect(failure).toMatchObject({ message: "Internal server error" })
      expect(getBuiltInAiRequestId(failure)).toBe(mocks.streamStep.mock.calls[0]![0].requestId)
    })

    // Ended as if it were whole, with part of an answer: closed here, the AI
    // SDK would end the step as one that finished.
    it("fails a step whose stream ended with no finish, as an answer that was cut off", async () => {
      mocks.streamStep.mockResolvedValue(
        parts(
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: "The largest one is the gol" },
        ),
      )
      const { stream } = await model().doStream(call())
      const failure = await failed(readAll(stream))

      expect(failure).toBeInstanceOf(ChatAnswerCutOffError)
      expect(getBuiltInAiRequestId(failure)).toBe(mocks.streamStep.mock.calls[0]![0].requestId)
    })

    it("asks for a sign-in when the session is gone mid-answer", async () => {
      mocks.streamStep.mockResolvedValue(
        (async function* () {
          yield { type: "text-start", id: "t1" }
          throw Object.assign(new Error("Unauthorized"), { code: "UNAUTHORIZED" })
        })(),
      )
      const { stream } = await model().doStream(call())
      const failure = await failed(readAll(stream))
      expect((failure as BackgroundStreamError).code).toBe("UNAUTHORIZED")
      expect((failure as BackgroundStreamError).action).toBeDefined()
    })
  })

  it("only streams", () => {
    expect(() => model().doGenerate(call() as never)).toThrow(/only streams/)
  })
})
