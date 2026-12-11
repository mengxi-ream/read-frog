import type { HostedModelRequest } from "../../background-stream"
import type { LanguageModelV4 } from "../hosted-model"
import type { LogRecord } from "@/utils/logging/logger"
import {
  HOSTED_AI_CHAT_MAX_TOOLS,
  HOSTED_AI_CHAT_STEP_LIMITS,
  HOSTED_AI_CHAT_STEP_MAX_LIMITS,
} from "@read-frog/api-contract"
import { dynamicTool, isStepCount, jsonSchema, streamText } from "ai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  ChatAnswerCutOffError,
  ChatContextOverflowError,
  ChatStepTooLargeError,
} from "@/utils/chat/recovery"
import { getBuiltInAiRequestId } from "@/utils/hosted-ai/request-id"
import { resetLogging, setupLogging } from "@/utils/logging/logger"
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

  describe("thinking blocks Claude dropped from what a step sent", () => {
    async function warningsOf(inputTransformations: unknown): Promise<LogRecord[]> {
      const warnings: LogRecord[] = []
      setupLogging([{ minLevel: "warn", write: (record) => warnings.push(record) }])
      mocks.streamStep.mockResolvedValue(
        parts({
          type: "finish",
          finishReason: { unified: "stop", raw: "end_turn" },
          usage: USAGE,
          providerMetadata: { anthropic: { inputTransformations } },
        }),
      )
      try {
        const { stream } = await model().doStream(call())
        await readAll(stream)
      } finally {
        resetLogging()
      }
      return warnings
    }

    it("are logged: the history was changed and kept thinking it should have lost", async () => {
      const dropped = [
        { type: "thinking_dropped", reason: "signature_invalid", path: "messages.3.content.0" },
      ]

      expect(await warningsOf(dropped)).toMatchObject([
        { level: "warn", scope: "background/chat/hosted-model", fields: { dropped } },
      ])
    })

    it("are not logged when the list is empty, which is what a step that dropped none reports", async () => {
      expect(await warningsOf([])).toEqual([])
    })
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
    // Past what any plan's step takes; the server holds a step to its caller's plan's, too.
    it("is told apart as too long, and never sent, when the conversation is over a limit", async () => {
      const tooLong: Prompt = [
        ...PROMPT,
        {
          role: "user",
          content: [{ type: "text", text: "x".repeat(HOSTED_AI_CHAT_STEP_MAX_LIMITS.chars) }],
        },
      ]
      await expect(model().doStream(call({ prompt: tooLong }))).rejects.toBeInstanceOf(
        ChatContextOverflowError,
      )

      const tooMany: Prompt = Array.from(
        { length: HOSTED_AI_CHAT_STEP_MAX_LIMITS.messages + 1 },
        () => PROMPT[1]!,
      )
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

    // The plan the turn read was not the caller's: the turn cuts the
    // conversation to the limits the server names, and sends it again.
    it("tells a step past the caller's plan's limits apart, with the limits the server named", async () => {
      const data = { plan: "free", limits: HOSTED_AI_CHAT_STEP_LIMITS.free }
      mocks.streamStep.mockRejectedValue(
        Object.assign(new Error("Too large for this plan"), {
          code: "HOSTED_AI_CHAT_STEP_TOO_LARGE",
          status: 413,
          data,
        }),
      )
      const refusal = await failed(model().doStream(call()))
      expect(refusal).toBeInstanceOf(ChatStepTooLargeError)
      expect((refusal as ChatStepTooLargeError).limits).toEqual({
        messages: 200,
        chars: 96_000,
        optionChars: 64_000,
        jsonValues: 16_384,
      })
    })

    it("still takes the refusal for a step too large when it cannot read the limits named", async () => {
      mocks.streamStep.mockRejectedValue(
        Object.assign(new Error("Too large for this plan"), {
          code: "HOSTED_AI_CHAT_STEP_TOO_LARGE",
          data: { plan: "team" },
        }),
      )
      const refusal = await failed(model().doStream(call()))
      expect(refusal).toBeInstanceOf(ChatContextOverflowError)
      expect(refusal).not.toBeInstanceOf(ChatStepTooLargeError)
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
