import type { ModelMessage } from "ai"
import type { LanguageModelV4 } from "../hosted-model"
import type { ChatModel } from "../model"
import type { ContextLimits } from "@/utils/chat/budget"
import type { ChatConversationRecord } from "@/utils/chat/store"
import type { ChatSendRequest, ChatUIMessage, ChatUIMessageChunk } from "@/utils/chat/types"
import { dynamicTool, jsonSchema } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { hostedChatLimits } from "@/utils/chat/budget"
import { SUMMARY_INSTRUCTION } from "@/utils/chat/compaction"
import { ChatAnswerCutOffError, ChatContextOverflowError } from "@/utils/chat/recovery"
import { createConversationRecord } from "@/utils/chat/store"
import { chatSystemPrompt } from "@/utils/chat/system-prompt"
import { BackgroundStreamError } from "../../background-stream"
import { createPageTools } from "../page-tools"
import { startChatTurn } from "../turn"

type StreamPart =
  Awaited<ReturnType<LanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer Part>
    ? Part
    : never
type Prompt = Parameters<LanguageModelV4["doStream"]>[0]["prompt"]

type ReadPage = (input: unknown) => Promise<string>

const mocks = vi.hoisted(() => ({
  captureFeatureUsed: vi.fn<(properties: unknown, tab?: unknown) => Promise<void>>(async () => {}),
  recordActiveDay: vi.fn<() => Promise<void>>(async () => {}),
}))

const state = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  chatModel: undefined as unknown,
  readPage: undefined as unknown as import("vitest").Mock<(input: unknown) => Promise<string>>,
  /** The server's tool list as a turn waits for it; none, at once, unless a test sets it. */
  listTools: undefined as ((signal: AbortSignal) => Promise<unknown[] | null>) | undefined,
}))

vi.mock("@/utils/chat/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/chat/store")>()
  return {
    ...actual,
    readConversation: vi.fn<(id: string) => Promise<unknown>>(async (id) =>
      structuredClone(state.records.get(id)),
    ),
    writeConversation: vi.fn<(record: { id: string }) => Promise<void>>(async (record) => {
      state.records.set(record.id, structuredClone(record))
    }),
    pruneConversations: vi.fn<() => Promise<void>>(async () => {}),
  }
})

vi.mock("../../analytics", () => ({
  captureFeatureUsedEventInBackground: mocks.captureFeatureUsed,
}))

vi.mock("@/utils/feature-active-days", () => ({ recordFeatureActiveDay: mocks.recordActiveDay }))

vi.mock("../model", () => ({
  resolveChatModel: vi.fn<() => Promise<unknown>>(async () => state.chatModel),
}))

vi.mock("../notebook-tools", () => ({
  listNotebookTools: vi.fn<(signal: AbortSignal) => Promise<unknown[] | null>>(async (signal) =>
    state.listTools ? await state.listTools(signal) : [],
  ),
  createNotebookTools: vi.fn<() => object>(() => ({})),
}))

vi.mock("../page-tools", () => ({
  createPageTools: vi.fn<() => object>(() => ({
    read_page: dynamicTool({
      description: "Read the page.",
      inputSchema: jsonSchema({ type: "object", properties: {}, additionalProperties: true }),
      execute: async (input) => ({ text: await state.readPage(input) }),
      toModelOutput: ({ output }) => ({ type: "text", value: (output as { text: string }).text }),
    }),
  })),
}))

/** What a step's model says it counted. A provider that counts nothing says so with no totals. */
interface Counted {
  input: number
  /** All of the output, the thinking in it included. */
  output: number
  reasoning?: number
}

const usageOf = (counted: Counted | undefined) => ({
  inputTokens: {
    total: counted?.input,
    noCache: counted?.input,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: {
    total: counted?.output,
    text: counted === undefined ? undefined : counted.output - (counted.reasoning ?? 0),
    reasoning: counted?.reasoning,
  },
})
const SIGNATURE = { anthropic: { signature: "sig-1" } }

type StepEnd =
  | "stop"
  | "tool-calls"
  | "error"
  | "interrupted"
  | "length"
  | "content-filter"
  | "other"

const finish = (unified: StepEnd, counted?: Counted): StreamPart => ({
  type: "finish",
  finishReason: { unified, raw: unified },
  usage: usageOf(counted),
})

/** A step that thinks, then calls read_page. */
const callsReadPage = (id = "call_1", counted?: Counted): StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "reasoning-start", id: "r1" },
  { type: "reasoning-delta", id: "r1", delta: "I should read the page." },
  { type: "reasoning-end", id: "r1", providerMetadata: SIGNATURE },
  { type: "tool-call", toolCallId: id, toolName: "read_page", input: "{}" },
  finish("tool-calls", counted),
]

/** A step that answers. */
const says = (text: string, counted?: Counted): StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: text },
  { type: "text-end", id: "t1" },
  finish("stop", counted),
]

type Step = StreamPart[] | Error | ((signal: AbortSignal | undefined) => ReadableStream<StreamPart>)

/** A model that plays `steps` in order, one a call, and keeps what each call was sent. */
function scriptModel(steps: Step[]) {
  const queue = [...steps]
  const prompts: Prompt[] = []
  const tools: unknown[] = []
  const model = new MockLanguageModelV4({
    provider: "test",
    modelId: "test-model",
    doStream: async (options) => {
      prompts.push(structuredClone(options.prompt))
      tools.push(options.tools)
      const step = queue.shift()
      if (step === undefined)
        throw new Error("The model was called more often than the test scripted")
      if (step instanceof Error) throw step
      if (typeof step === "function") return { stream: step(options.abortSignal) }
      return {
        stream: new ReadableStream<StreamPart>({
          start(controller) {
            for (const part of step) controller.enqueue(part)
            controller.close()
          },
        }),
      }
    },
  })
  return { model, prompts, tools }
}

function useModel(
  steps: Step[],
  options: { limits?: ContextLimits; key?: string; builtIn?: boolean } = {},
) {
  const scripted = scriptModel(steps)
  state.chatModel = {
    model: scripted.model,
    name: "Test model",
    instructions: (system) => system,
    settings: {},
    limits: options.limits ?? { tokens: 80_000 },
    key: options.key ?? "test-model",
    builtIn: options.builtIn ?? false,
    provider: { provider: "openai", backend_kind: "llm" },
  } satisfies ChatModel
  return scripted
}

function userMessage(id: string, text: string): ChatUIMessage {
  return {
    id,
    role: "user",
    parts: [
      { type: "text", text },
      { type: "data-page", data: { title: "Frogs", url: "https://example.com/frogs" } },
    ],
  }
}

const submit = (text: string, id = `u-${text}`): ChatSendRequest => ({
  type: "send",
  chatId: "chat-1",
  tabId: 7,
  trigger: "submit-message",
  message: userMessage(id, text),
})

async function run(request: ChatSendRequest, signal = new AbortController().signal) {
  const turn = await startChatTurn(request, signal)
  const chunks: ChatUIMessageChunk[] = []
  const reader = turn.stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    // As the run registry reads it: a copy of each chunk as it was sent.
    chunks.push(structuredClone(value))
  }
  return { chunks, failure: turn.failure(), record: stored() }
}

function stored(): ChatConversationRecord {
  return state.records.get("chat-1") as ChatConversationRecord
}

const roles = (messages: readonly { role: string }[]) => messages.map((message) => message.role)
/** What the markers of a saved answer say, in order. One that says nothing shows as its state. */
const savedMarkers = (message: ChatUIMessage | undefined) =>
  (message?.parts ?? []).flatMap((part) =>
    part.type === "data-compaction" ? [part.data.kind ?? part.data.state] : [],
  )
const hasReasoning = (value: unknown) => JSON.stringify(value).includes('"reasoning"')

/** A conversation that already holds `turns` turns, each `chars` characters of answer. */
function seed(
  turns: number,
  chars: number,
  overrides: Partial<ChatConversationRecord> = {},
  fill = "x",
) {
  const record = createConversationRecord("chat-1")
  for (let index = 1; index <= turns; index++) {
    record.messages.push(userMessage(`u${index}`, `question ${index}`), {
      id: `a${index}`,
      role: "assistant",
      parts: [{ type: "text", text: `answer ${index}` }],
    })
    record.context.push(
      { role: "user", content: [{ type: "text", text: `question ${index}` }] },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "thinking", providerOptions: SIGNATURE },
          { type: "text", text: `answer ${index} ${fill.repeat(chars)}` },
        ],
      },
    )
  }
  state.records.set("chat-1", { ...record, ...overrides })
}

beforeEach(() => {
  mocks.captureFeatureUsed.mockClear()
  mocks.recordActiveDay.mockClear()
  state.records.clear()
  state.readPage = vi.fn<ReadPage>(async () => "The goliath frog is the largest frog.")
  state.listTools = undefined
})

describe("startChatTurn", () => {
  it("runs the tool loop and streams it as one answer", async () => {
    const { prompts } = useModel([callsReadPage(), says("It is the goliath frog.")])
    const { chunks, failure } = await run(submit("Which frog is the largest?"))

    expect(failure).toBeNull()
    expect(state.readPage).toHaveBeenCalledTimes(1)
    expect(chunks[0]).toMatchObject({ type: "start", messageMetadata: { model: "Test model" } })
    expect(chunks.filter((chunk) => chunk.type === "start")).toHaveLength(1)
    expect(chunks.at(-1)).toEqual({ type: "finish" })
    expect(chunks.map((chunk) => chunk.type)).toEqual(
      expect.arrayContaining([
        "reasoning-delta",
        "tool-input-available",
        "tool-output-available",
        "text-delta",
      ]),
    )
    // The second call was sent the page.
    expect(JSON.stringify(prompts[1])).toContain("The goliath frog is the largest frog.")
  })

  it("runs a tool call whose input ends with a closing bracket too many", async () => {
    const calls = (input: string): StreamPart[] => [
      { type: "stream-start", warnings: [] },
      { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input },
      finish("tool-calls"),
    ]
    useModel([calls('{"part":{"index":2}}}'), says("Read.")])
    const { chunks, failure } = await run(submit("Read part 2"))

    expect(failure).toBeNull()
    expect(state.readPage).toHaveBeenCalledWith({ part: { index: 2 } })
    expect(chunks.map((chunk) => chunk.type)).not.toContain("tool-input-error")

    // An input that is wrong in another way still fails, and the model is told.
    state.records.clear()
    vi.mocked(state.readPage).mockClear()
    const { prompts } = useModel([calls('{"part":'), says("Could not read.")])
    const second = await run(submit("Read part 2"))
    expect(state.readPage).not.toHaveBeenCalled()
    expect(second.chunks.map((chunk) => chunk.type)).toContain("tool-input-error")
    expect(JSON.stringify(prompts[1])).toContain("Invalid input for tool read_page")
  })

  it("keeps thinking signatures out of what the panel is sent", async () => {
    useModel([callsReadPage(), says("Done.")])
    const { chunks, record } = await run(submit("Read it"))
    expect(JSON.stringify(chunks)).not.toContain("sig-1")
    expect(JSON.stringify(record.messages)).not.toContain("sig-1")
    // The model's side keeps them: Claude wants its thinking back as it wrote it.
    expect(JSON.stringify(record.context)).toContain("sig-1")
  })

  it("saves the answer the panel shows and the messages the model was given, apart", async () => {
    useModel([callsReadPage(), says("It is the goliath frog.")])
    const { record } = await run(submit("Which frog is the largest?"))

    expect(record.title).toBe("Which frog is the largest?")
    expect(roles(record.messages)).toEqual(["user", "assistant"])
    expect(record.messages[1]!.parts.map((part) => part.type)).toEqual([
      "step-start",
      "reasoning",
      "dynamic-tool",
      "step-start",
      "text",
    ])
    expect(roles(record.context)).toEqual(["user", "assistant", "tool", "assistant"])
    expect(record.context[0]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "Which frog is the largest?" },
        { type: "text", text: '<page title="Frogs" url="https://example.com/frogs" />' },
      ],
    })
    expect(record.lastError).toBeNull()
    expect(record.fingerprint).toEqual(expect.any(String))
  })

  // A provider's prompt cache, and Claude's check of its thinking blocks, both
  // read the conversation back from its start: a next turn that sent anything
  // before its end differently would miss the one and fail the other.
  it("sends the next turn everything the last one was sent and answered, unchanged, then the new message", async () => {
    const first = useModel([callsReadPage(), says("It is the goliath frog.")])
    await run(submit("Which frog is the largest?"))
    const sentBefore = first.prompts[1]!

    const second = useModel([says("About 3.3 kg.")])
    await run(submit("How heavy is it?"))
    const sentNow = second.prompts[0]!

    expect(sentNow.slice(0, sentBefore.length)).toEqual(sentBefore)
    expect(roles(sentNow.slice(sentBefore.length))).toEqual(["assistant", "user"])
    expect(hasReasoning(sentNow)).toBe(true)
    expect(JSON.stringify(sentNow)).toContain("sig-1")
  })

  it("removes reasoning from the whole conversation when the model changed", async () => {
    useModel([callsReadPage(), says("It is the goliath frog.")])
    await run(submit("Which frog is the largest?"))

    const other = useModel([says("About 3.3 kg.")], { key: "another-model" })
    const { record } = await run(submit("How heavy is it?"))

    expect(hasReasoning(other.prompts[0])).toBe(false)
    expect(JSON.stringify(other.prompts[0])).not.toContain("sig-1")
    expect(hasReasoning(record.context)).toBe(false)
    // The page it read is still there.
    expect(JSON.stringify(other.prompts[0])).toContain("The goliath frog is the largest frog.")
  })

  // With no tool call in it an answer is whole as far as it got, whatever ended
  // it: the limit on a step's output, or a gateway's own word for the end.
  it.each<StepEnd>(["length", "other"])(
    "keeps an answer that ended on %s with no tool call in it",
    async (reason) => {
      useModel([
        [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: "Frogs are amphibians, and" },
          { type: "text-end", id: "t1" },
          finish(reason),
        ],
      ])
      const { failure, record } = await run(submit("Tell me everything about frogs"))

      expect(failure).toBeNull()
      expect(roles(record.context)).toEqual(["user", "assistant"])
      expect(roles(record.messages)).toEqual(["user", "assistant"])
    },
  )

  describe("a conversation too long for the model", () => {
    // Four turns and the system prompt come to some 4,700 tokens: past 70% of
    // this, where a conversation is compacted, and short of 92%, so the request
    // for the summary still carries all of it.
    const limits = { tokens: 6_000 }

    it("has the model summarize what came before, and goes on with the summary and the last two turns", async () => {
      seed(4, 2_800)
      const before = structuredClone(stored())
      const { prompts, tools } = useModel([says("SUMMARY OF TURNS"), says("A new answer.")], {
        limits,
      })
      const { chunks, record, failure } = await run(submit("question 5"))

      expect(failure).toBeNull()
      // The summary was asked for at the end of the conversation as it stood,
      // with the same tools as any other step.
      const summaryRequest = prompts[0]!
      expect(summaryRequest.at(-1)).toMatchObject({
        role: "user",
        content: [{ type: "text", text: SUMMARY_INSTRUCTION }],
      })
      expect(JSON.stringify(summaryRequest)).toContain("answer 1")
      expect(JSON.stringify(summaryRequest)).not.toContain("question 5")
      expect(tools[0]).toEqual(tools[1])

      // The answer was asked for with the summary in place of the first turns.
      const sent = prompts[1]!
      const texts = JSON.stringify(sent)
      expect(texts).toContain("[Summary of the conversation so far]\\nSUMMARY OF TURNS")
      expect(texts).not.toContain("answer 1 ")
      expect(texts).not.toContain("answer 2 ")
      expect(texts).toContain("answer 3 ")
      expect(texts).toContain("answer 4 ")
      expect(texts).toContain("question 5")
      expect(hasReasoning(sent)).toBe(false)

      // The panel is told while it happens and what the model was given instead.
      const markers = chunks.filter((chunk) => chunk.type === "data-compaction")
      expect(markers.map((chunk) => chunk.data)).toEqual([
        { state: "running" },
        { state: "done", kind: "summary", summary: "SUMMARY OF TURNS" },
      ])
      expect(new Set(markers.map((chunk) => chunk.id)).size).toBe(1)

      // The panel still shows every message.
      expect(record.messages.slice(0, before.messages.length)).toEqual(before.messages)
      expect(roles(record.messages).slice(-2)).toEqual(["user", "assistant"])
      // The summary's own text is not part of the answer.
      expect(
        JSON.stringify(record.messages.at(-1)!.parts.filter((part) => part.type === "text")),
      ).not.toContain("SUMMARY OF TURNS")
    })

    it("drops the oldest turns instead when the summary cannot be written", async () => {
      seed(4, 2_800)
      const { prompts } = useModel([new Error("overloaded"), says("A new answer.")], { limits })
      const { chunks, failure, record } = await run(submit("question 5"))

      expect(failure).toBeNull()
      expect(chunks.filter((chunk) => chunk.type === "data-compaction").at(-1)?.data).toEqual({
        state: "done",
        kind: "trimmed",
      })
      const texts = JSON.stringify(prompts[1])
      expect(texts).toContain("earliest messages of this conversation were removed")
      expect(texts).not.toContain("answer 1 ")
      expect(texts).toContain("question 5")
      expect(roles(record.messages).slice(-2)).toEqual(["user", "assistant"])
      // The step went through without them, so they are gone for good.
      expect(JSON.stringify(record.context)).not.toContain("answer 1 ")
    })

    // The request for the summary went through and its answer did not come
    // whole: what was written is the beginning of a summary, or none at all.
    it.each<[string, StreamPart[]]>([
      ["broke off on its provider's error", [{ type: "error", error: new Error("Overloaded") }]],
      ["ended on a finish that says error", [finish("error")]],
      ["broke off without a word", [finish("interrupted")]],
      ["was cut by a filter", [finish("content-filter")]],
      [
        "went on to a tool call",
        [
          { type: "tool-call", toolCallId: "call_s", toolName: "read_page", input: "{}" },
          finish("tool-calls"),
        ],
      ],
    ])("drops the oldest turns instead when the summary %s", async (_how, ending) => {
      seed(4, 2_800)
      const { prompts } = useModel(
        [
          [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t1" },
            { type: "text-delta", id: "t1", delta: "The user asked about frogs, and" },
            { type: "text-end", id: "t1" },
            ...ending,
          ],
          says("A new answer."),
        ],
        { limits },
      )
      const { failure, record } = await run(submit("question 5"))

      expect(failure).toBeNull()
      expect(JSON.stringify(prompts[1])).not.toContain("The user asked about frogs, and")
      expect(JSON.stringify(prompts[1])).toContain("earliest messages of this conversation")
      expect(JSON.stringify(record.context)).not.toContain("The user asked about frogs, and")
      expect(savedMarkers(record.messages.at(-1))).toEqual(["trimmed"])
      expect(state.readPage).not.toHaveBeenCalled()
    })

    // It holds more of the turns it stands for than dropping them would leave.
    it("keeps a summary that ran into the limit on a step's output", async () => {
      seed(4, 2_800)
      const { prompts } = useModel(
        [
          [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t1" },
            { type: "text-delta", id: "t1", delta: "SUMMARY AS FAR AS IT GOT" },
            { type: "text-end", id: "t1" },
            finish("length"),
          ],
          says("A new answer."),
        ],
        { limits },
      )
      const { failure } = await run(submit("question 5"))

      expect(failure).toBeNull()
      expect(JSON.stringify(prompts[1])).toContain(
        "[Summary of the conversation so far]\\nSUMMARY AS FAR AS IT GOT",
      )
    })

    // Offline, signed out or with the quota used up, the summary cannot be
    // written and the step after it fails the same way. Turns dropped for that
    // step would be lost for an answer that never came.
    it("keeps every turn when no step goes through after the summary could not be written", async () => {
      seed(4, 2_800)
      const before = structuredClone(stored().context)
      useModel([new Error("Quota used up"), new Error("Quota used up")], { limits })
      const { chunks, failure, record } = await run(submit("question 5"))

      expect(failure).toMatchObject({ message: "Quota used up" })
      expect(record.context.slice(0, before.length)).toEqual(before)
      expect(roles(record.context.slice(before.length))).toEqual(["user"])
      // The panel is not told that anything was shortened.
      expect(
        chunks.filter((chunk) => chunk.type === "data-compaction").map((chunk) => chunk.data),
      ).toEqual([{ state: "running" }, { state: "done" }])
      expect(JSON.stringify(record.messages)).not.toContain("trimmed")

      // Tried again once the model answers, the summary is written after all.
      const { prompts } = useModel([says("SUMMARY"), says("A new answer.")], { limits })
      const again = await run({ type: "send", chatId: "chat-1", trigger: "continue" })
      expect(again.failure).toBeNull()
      expect(JSON.stringify(prompts[0])).toContain("answer 1 ")
      expect(JSON.stringify(prompts[1])).toContain("[Summary of the conversation so far]\\nSUMMARY")
    })

    it("tells the panel of turns dropped for want of a summary once a step went through without them", async () => {
      seed(4, 2_800)
      useModel([new Error("overloaded"), callsReadPage(), says("A new answer.")], { limits })
      const { chunks } = await run(submit("question 5"))

      const types = chunks.map((chunk) =>
        chunk.type === "data-compaction"
          ? `compaction:${chunk.data.kind ?? chunk.data.state}`
          : chunk.type,
      )
      // Said after the first step that finished, not while it was still to be seen whether one would.
      expect(types.indexOf("compaction:trimmed")).toBeGreaterThan(
        types.indexOf("tool-input-available"),
      )
      expect(types.filter((type) => type === "compaction:trimmed")).toHaveLength(1)
    })

    // The step that went through saved the conversation without the dropped
    // turns. The answer as of that step was taken before its marker said so.
    it("still says that turns were dropped when a later step of the turn fails", async () => {
      seed(4, 2_800)
      useModel([new Error("overloaded"), callsReadPage(), new Error("Rate limit reached")], {
        limits,
      })
      const { failure, record } = await run(submit("question 5"))

      expect(failure).toMatchObject({ message: "Rate limit reached" })
      expect(JSON.stringify(record.context)).not.toContain("answer 1 ")
      expect(savedMarkers(record.messages.at(-1))).toEqual(["trimmed"])
    })

    // The summary is written of what the first cut left, so the turns that cut
    // dropped are in neither the conversation nor the summary.
    it("says that turns were dropped when a summary is written later in the turn", async () => {
      seed(4, 2_800)
      const tooLong = new Error(
        "This model's maximum context length is 4096 tokens. However, your messages resulted in 4200 tokens.",
      )
      const { prompts } = useModel(
        [new Error("overloaded"), tooLong, says("SUMMARY"), says("A new answer.")],
        { limits },
      )
      const { failure, record } = await run(submit("question 5"))

      expect(failure).toBeNull()
      expect(JSON.stringify(prompts[2])).not.toContain("answer 1 ")
      expect(JSON.stringify(record.context)).toContain("SUMMARY")
      expect(savedMarkers(record.messages.at(-1))).toEqual(["trimmed", "summary"])
    })

    it("says once that turns were dropped when no summary can be written the second time either", async () => {
      seed(4, 2_800)
      const tooLong = new Error(
        "This model's maximum context length is 4096 tokens. However, your messages resulted in 4200 tokens.",
      )
      const { prompts } = useModel(
        [new Error("overloaded"), tooLong, new Error("overloaded"), says("A new answer.")],
        { limits },
      )
      const { failure, record } = await run(submit("question 5"))

      expect(failure).toBeNull()
      // Turns were dropped both times: the answer came with the last turn alone.
      expect(JSON.stringify(prompts[1])).toContain("answer 4 ")
      expect(JSON.stringify(prompts[3])).not.toContain("answer 4 ")
      expect(savedMarkers(record.messages.at(-1))).toEqual(["trimmed", "done"])
    })

    it("says nothing of a cut to fit when the step it was made for does not go through", async () => {
      state.readPage = vi.fn<ReadPage>(async () => "p".repeat(9_000))
      const reads = Array.from({ length: 3 }, (_, index) => callsReadPage(`call_${index + 1}`))
      // Three results are past what a step may carry: the fourth step is cut to fit.
      useModel([...reads, new Error("Rate limit reached")], { limits: { tokens: 7_800 } })
      await run(submit("Read all of it"))
      const before = structuredClone(stored().context)

      // Tried again, the turn's first step is cut to fit, and fails too.
      useModel([new Error("Rate limit reached")], { limits: { tokens: 7_800 } })
      const { failure, record } = await run({ type: "send", chatId: "chat-1", trigger: "continue" })

      expect(failure).toMatchObject({ message: "Rate limit reached" })
      expect(record.context).toEqual(before)
      expect(record.messages.flatMap(savedMarkers)).toEqual([])
    })

    it("cuts earlier tool results when one turn's reading fills the conversation", async () => {
      state.readPage = vi.fn<ReadPage>(async () => "p".repeat(9_000))
      const reads = Array.from({ length: 5 }, (_, index) => callsReadPage(`call_${index + 1}`))
      const { prompts } = useModel([...reads, says("Read.")], { limits: { tokens: 7_800 } })
      const { chunks, failure, record } = await run(submit("Read all of it"))

      expect(failure).toBeNull()
      const lastSent = prompts.at(-1)!
      const results = lastSent
        .flatMap((message) => (message.role === "tool" ? message.content : []))
        .map((part) => (part.type === "tool-result" ? JSON.stringify(part.output).length : 0))
      // The result the model has not read yet is whole; the ones before are cut.
      expect(results.at(-1)).toBeGreaterThan(9_000)
      expect(Math.max(...results.slice(0, -1))).toBeLessThan(2_300)
      expect(hasReasoning(lastSent)).toBe(false)
      // Said once, though it was cut to fit again before each of the last steps.
      expect(
        chunks.filter((chunk) => chunk.type === "data-compaction" && chunk.data.kind === "trimmed"),
      ).toHaveLength(1)
      // And said before the first step that was cut to fit, the fourth, not after it.
      const parts = record.messages.at(-1)!.parts.map((part) => part.type)
      const before = parts.slice(0, parts.indexOf("data-compaction"))
      expect(before.filter((type) => type === "step-start")).toHaveLength(3)
    })

    // The fourth step is cut to fit and kept. Its marker is given what it says
    // after the answer as of that step was taken.
    it("still says that a step was cut to fit when a later step of the turn fails", async () => {
      state.readPage = vi.fn<ReadPage>(async () => "p".repeat(9_000))
      const reads = Array.from({ length: 4 }, (_, index) => callsReadPage(`call_${index + 1}`))
      useModel([...reads, new Error("Rate limit reached")], { limits: { tokens: 7_800 } })
      const { failure, record } = await run(submit("Read all of it"))

      expect(failure).toMatchObject({ message: "Rate limit reached" })
      const answer = record.messages.at(-1)!
      expect(savedMarkers(answer)).toEqual(["trimmed"])
      const parts = answer.parts.map((part) => part.type)
      const before = parts.slice(0, parts.indexOf("data-compaction"))
      expect(before.filter((type) => type === "step-start")).toHaveLength(3)
    })

    it("says above an answer that the conversation was cut to fit for it", async () => {
      state.readPage = vi.fn<ReadPage>(async () => "p".repeat(9_000))
      const reads = Array.from({ length: 3 }, (_, index) => callsReadPage(`call_${index + 1}`))
      useModel([...reads, new Error("Rate limit reached")], { limits: { tokens: 7_800 } })
      await run(submit("Read all of it"))

      // Tried again, the answer comes in one step, which is cut to fit.
      useModel([says("Read.")], { limits: { tokens: 7_800 } })
      const { failure, record } = await run({ type: "send", chatId: "chat-1", trigger: "continue" })

      expect(failure).toBeNull()
      const answer = record.messages.at(-1)!
      expect(answer.parts.map((part) => part.type)).toEqual([
        "data-compaction",
        "step-start",
        "text",
      ])
      expect(savedMarkers(answer)).toEqual(["trimmed"])
    })

    // Eight turns are more than the request for a summary may carry here: it
    // is written of the last ones, and the first are in neither the summary
    // nor the conversation.
    it("says that turns were dropped when the summary was written without them", async () => {
      seed(8, 2_800)
      const { prompts } = useModel([says("SUMMARY"), says("A new answer.")], { limits })
      const { failure, record } = await run(submit("question 9"))

      expect(failure).toBeNull()
      const request = JSON.stringify(prompts[0])
      expect(request).toContain("Write a summary that will replace everything above")
      expect(request).toContain("earliest messages of this conversation were removed")
      expect(request).not.toContain("answer 1 ")
      expect(request).toContain("answer 8 ")
      expect(JSON.stringify(record.context)).not.toContain("answer 1 ")
      expect(savedMarkers(record.messages.at(-1))).toEqual(["trimmed", "summary"])
    })

    describe("when its answer is written again", () => {
      const again: ChatSendRequest = {
        type: "send",
        chatId: "chat-1",
        trigger: "regenerate-message",
      }

      // The answer that held the line goes, and the model still has the
      // summary in place of the first turns. Nothing would write the line
      // again: the conversation fits as it is.
      it("still says that earlier messages were summarized, with the summary to open", async () => {
        seed(4, 2_800)
        useModel([says("SUMMARY OF TURNS"), says("A new answer.")], { limits })
        await run(submit("question 5"))
        expect(savedMarkers(stored().messages.at(-1))).toEqual(["summary"])

        // What is saved while the answer is still to come.
        let whileAnswering: ChatUIMessage | undefined
        const { prompts } = useModel(
          [
            () => {
              whileAnswering = stored().messages.at(-1)
              return new ReadableStream<StreamPart>({
                start(controller) {
                  for (const part of says("Another answer.")) controller.enqueue(part)
                  controller.close()
                },
              })
            },
          ],
          { limits },
        )
        const { chunks, failure, record } = await run(again)

        expect(failure).toBeNull()
        expect(prompts).toHaveLength(1)
        expect(JSON.stringify(prompts[0])).toContain("SUMMARY OF TURNS")
        expect(JSON.stringify(prompts[0])).not.toContain("answer 1 ")
        const answer = record.messages.at(-1)!
        // Saved from the first, as the beginning of the answer that then came.
        expect(whileAnswering).toMatchObject({ id: answer.id, role: "assistant" })
        expect(savedMarkers(whileAnswering)).toEqual(["summary"])
        expect(whileAnswering!.parts).toHaveLength(1)

        expect(roles(record.messages).slice(-2)).toEqual(["user", "assistant"])
        expect(answer.parts.map((part) => part.type)).toEqual([
          "data-compaction",
          "step-start",
          "text",
        ])
        expect(answer.parts[0]).toMatchObject({
          data: { state: "done", kind: "summary", summary: "SUMMARY OF TURNS" },
        })
        expect(JSON.stringify(record.messages)).toContain("Another answer.")
        expect(JSON.stringify(record.messages)).not.toContain("A new answer.")
        // The panel dropped the line with the answer, and is sent it with the new one.
        expect(chunks.slice(0, 2)).toMatchObject([
          { type: "start", messageId: answer.id },
          { type: "data-compaction", data: { kind: "summary", summary: "SUMMARY OF TURNS" } },
        ])
      })

      it("still says that turns were dropped", async () => {
        seed(4, 2_800)
        useModel([new Error("overloaded"), says("A new answer.")], { limits })
        await run(submit("question 5"))
        expect(savedMarkers(stored().messages.at(-1))).toEqual(["trimmed"])

        const { prompts } = useModel([says("Another answer.")], { limits })
        const { record } = await run(again)

        expect(JSON.stringify(prompts[0])).toContain("earliest messages of this conversation")
        expect(savedMarkers(record.messages.at(-1))).toEqual(["trimmed"])
      })

      // The second turn's reading had the first turn's result cut, and that
      // result stays cut when the second turn's answer goes.
      it("still says that an earlier turn's tool results were cut", async () => {
        state.readPage = vi.fn<ReadPage>(async () => "p".repeat(9_000))
        // One result fits with room to spare, and two are past what a step may carry.
        const room = { limits: { tokens: 7_000 } }
        useModel([callsReadPage("call_1"), says("It is long.")], room)
        await run(submit("Read the first part", "u1"))
        useModel([callsReadPage("call_2"), says("Read.")], room)
        await run(submit("Read the second part", "u2"))
        expect(stored().messages.map(savedMarkers)).toEqual([[], [], [], ["trimmed"]])

        // Written again, the answer reads twice, and is cut to fit once more.
        const { prompts } = useModel(
          [callsReadPage("call_3"), callsReadPage("call_4"), says("Read again.")],
          room,
        )
        const { failure, record } = await run(again)

        expect(failure).toBeNull()
        expect(JSON.stringify(prompts[0])).toContain("cut to save space")
        // Said once, by the line that stayed.
        expect(record.messages.map(savedMarkers)).toEqual([[], [], [], ["trimmed"]])
        expect(record.messages.at(-1)!.parts[0]).toMatchObject({ type: "data-compaction" })
        const lastSent = JSON.stringify(prompts.at(-1))
        expect(lastSent.split("cut to save space")).toHaveLength(3)
      })

      // One turn read more than fits, and only its own results were cut. With
      // its answer they are gone, and the conversation is the question again.
      it("says nothing of a cut that was only of what the answer itself had read", async () => {
        state.readPage = vi.fn<ReadPage>(async () => "p".repeat(9_000))
        const reads = Array.from({ length: 5 }, (_, index) => callsReadPage(`call_${index + 1}`))
        useModel([...reads, says("Read.")], { limits: { tokens: 7_800 } })
        await run(submit("Read all of it"))
        expect(savedMarkers(stored().messages.at(-1))).toEqual(["trimmed"])

        const { prompts } = useModel([says("In short: frogs.")], { limits: { tokens: 7_800 } })
        const { record } = await run(again)

        expect(roles(prompts[0]!)).toEqual(["system", "user"])
        expect(savedMarkers(record.messages.at(-1))).toEqual([])
      })

      // The provider refused the step after the first summary, and a second
      // was written of the first and the turns kept beside it.
      it("keeps the summary the model is given, of two written in the answer", async () => {
        seed(4, 2_800)
        const tooLong = new Error(
          "This model's maximum context length is 4096 tokens. However, your messages resulted in 4200 tokens.",
        )
        useModel([says("SUMMARY ONE"), tooLong, says("SUMMARY TWO"), says("A new answer.")], {
          limits,
        })
        const first = await run(submit("question 5"))
        expect(first.failure).toBeNull()
        const written = first.record.messages
          .at(-1)!
          .parts.flatMap((part) =>
            part.type === "data-compaction" ? [part.data.summary ?? part.data.kind] : [],
          )
        expect(written).toEqual(["SUMMARY ONE", "trimmed", "SUMMARY TWO"])

        const { prompts } = useModel([says("Another answer.")], { limits })
        const { record } = await run(again)

        expect(JSON.stringify(prompts[0])).toContain("SUMMARY TWO")
        expect(JSON.stringify(prompts[0])).not.toContain("SUMMARY ONE")
        const kept = record.messages
          .at(-1)!
          .parts.flatMap((part) =>
            part.type === "data-compaction" ? [[part.id, part.data.summary ?? part.data.kind]] : [],
          )
        expect(kept).toEqual([
          ["compaction-0", "trimmed"],
          ["compaction-1", "SUMMARY TWO"],
        ])
      })

      // Signed out, or with no model set: the turn fails before it has an answer to write to.
      it("keeps the line when the answer cannot be started, and through trying again", async () => {
        seed(4, 2_800)
        useModel([says("SUMMARY OF TURNS"), says("A new answer.")], { limits })
        await run(submit("question 5"))

        const { resolveChatModel } = await import("../model")
        vi.mocked(resolveChatModel).mockRejectedValueOnce(new Error("Log in to use this provider"))
        const failed = await run(again)

        expect(failed.failure).toMatchObject({ message: "Log in to use this provider" })
        expect(failed.chunks).toEqual([])
        expect(roles(failed.record.messages).slice(-2)).toEqual(["user", "assistant"])
        expect(savedMarkers(failed.record.messages.at(-1))).toEqual(["summary"])

        useModel([says("Another answer.")], { limits })
        const { failure, record } = await run({
          type: "send",
          chatId: "chat-1",
          trigger: "continue",
        })

        expect(failure).toBeNull()
        expect(record.messages.flatMap(savedMarkers)).toEqual(["summary"])
        expect(JSON.stringify(record.messages.at(-1))).toContain("Another answer.")
      })
    })

    // Built-in AI's limits are in several units. Lowering each by what the
    // refused step held of it would leave no room for the messages the turn
    // already has, and every result would be cut to a stub from then on.
    it("still gives the model what it has just read after a step was refused in a long turn", async () => {
      state.readPage = vi.fn<ReadPage>(async () => "p".repeat(12_000))
      const reads = (from: number, count: number) =>
        Array.from({ length: count }, (_, index) => callsReadPage(`call_${from + index}`))
      const { prompts } = useModel(
        [
          ...reads(1, 6),
          new ChatContextOverflowError("messages may hold at most 96000 characters in all"),
          ...reads(7, 1),
          says("Read."),
        ],
        { limits: hostedChatLimits("pro"), builtIn: true },
      )
      const { failure } = await run(submit("Read all of it"))

      expect(failure).toBeNull()
      const results = prompts
        .at(-1)!
        .flatMap((message) => (message.role === "tool" ? message.content : []))
        .map((part) => (part.type === "tool-result" ? JSON.stringify(part.output).length : 0))
      expect(results).toHaveLength(7)
      expect(results.at(-1)).toBeGreaterThan(12_000)
      expect(Math.max(...results.slice(0, -1))).toBeLessThan(2_300)
    })
  })

  describe("a conversation counted by its model", () => {
    const summaryAsked = (prompt: Prompt | undefined) =>
      JSON.stringify(prompt?.at(-1)).includes(JSON.stringify(SUMMARY_INSTRUCTION))

    // The four turns, the system prompt and the tool are estimated at some
    // 4,700 tokens: 52% of this, short of the 70% where a conversation is
    // compacted.
    const limits = { tokens: 9_000 }

    it("compacts by what the model counted for the last step, where the estimate would not", async () => {
      seed(4, 2_800)
      // The model counts the step at one and a half times the estimate.
      const first = useModel([says("Answer 5.", { input: 7_000, output: 50 })], { limits })
      const { record } = await run(submit("question 5"))
      expect(first.prompts).toHaveLength(1)
      expect(record.tokenScale).toEqual({ model: "test-model", scale: expect.closeTo(1.5, 1) })

      const second = useModel([says("SUMMARY"), says("Answer 6.")], { limits })
      const { failure } = await run(submit("question 6"))
      expect(failure).toBeNull()
      expect(summaryAsked(second.prompts[0])).toBe(true)
      expect(JSON.stringify(second.prompts[1])).toContain(
        "[Summary of the conversation so far]\\nSUMMARY",
      )
    })

    it("goes on without a summary on a model that counts fewer tokens than the estimate", async () => {
      // Estimated at 78% of 6,000 tokens; the model counts three fifths of that.
      seed(4, 2_800, { tokenScale: { model: "test-model", scale: 0.6 } })
      const { prompts } = useModel([says("Answer 5.")], { limits: { tokens: 6_000 } })
      const { failure } = await run(submit("question 5"))

      expect(failure).toBeNull()
      expect(prompts).toHaveLength(1)
      expect(JSON.stringify(prompts[0])).toContain("answer 1 ")
    })

    // The conversation shows a summary of a step's thinking, or nothing, and
    // the estimate sees no more. The thinking is in the conversation all the
    // same, as the provider's own state: Claude Haiku 5.5, GPT-6 Luna and
    // Gemini 3.8 Flash each counted it again in the input of every later step.
    it("counts the thinking in a step's output: it goes back with the conversation", async () => {
      seed(4, 2_800)
      // The model counts what it was sent as the estimate does, and thinks for 4,000 tokens.
      useModel([says("Answer 5.", { input: 4_700, output: 4_050, reasoning: 4_000 })], { limits })
      const { record } = await run(submit("question 5"))
      expect(record.tokenScale).toEqual({ model: "test-model", scale: expect.closeTo(1.85, 1) })

      // The next step would carry 8,750 tokens of the 9,000: summarized first.
      const { prompts } = useModel([says("SUMMARY"), says("Answer 6.")], { limits })
      const { failure } = await run(submit("question 6"))
      expect(failure).toBeNull()
      expect(summaryAsked(prompts[0])).toBe(true)
    })

    it("takes nothing from another model's count", async () => {
      seed(4, 2_800, { tokenScale: { model: "another-model", scale: 1.5 } })
      const { prompts } = useModel([says("Answer 5.")], { limits })
      const { record } = await run(submit("question 5"))

      expect(prompts).toHaveLength(1)
      expect(summaryAsked(prompts[0])).toBe(false)
      // This model counted nothing, so the other's count stays for when the conversation goes back to it.
      expect(record.tokenScale).toEqual({ model: "another-model", scale: 1.5 })
    })

    it("keeps the last count when a step reports none", async () => {
      const tokenScale = { model: "test-model", scale: 1.2 }
      seed(1, 100, { tokenScale })
      useModel([callsReadPage(), says("Read.")])
      const { record } = await run(submit("question 2"))

      expect(record.tokenScale).toEqual(tokenScale)
    })

    it("counts what a step's tools returned on top of what the model counted", async () => {
      state.readPage = vi.fn<ReadPage>(async () => "p".repeat(9_000))
      // Each step is counted at twice its estimate: 930 tokens for the first,
      // some 3,950 for the second, which carries the first 9,000 characters.
      const { prompts } = useModel(
        [
          callsReadPage("call_1", { input: 1_860, output: 30 }),
          callsReadPage("call_2", { input: 7_900, output: 30 }),
          says("Read."),
        ],
        { limits: { tokens: 12_000 } },
      )
      const { chunks, failure } = await run(submit("Read all of it"))

      expect(failure).toBeNull()
      const results = (prompt: Prompt) =>
        prompt
          .flatMap((message) => (message.role === "tool" ? message.content : []))
          .map((part) => (part.type === "tool-result" ? JSON.stringify(part.output).length : 0))
      // One result at twice its estimate is two thirds of the limit: sent whole.
      expect(results(prompts[1]!)).toEqual([expect.toSatisfy((length: number) => length > 9_000)])
      // Two are past it, though their estimate is under three fifths of it:
      // the one the model has read is cut.
      expect(results(prompts[2]!)[0]).toBeLessThan(2_300)
      expect(results(prompts[2]!)[1]).toBeGreaterThan(9_000)
      expect(
        chunks.filter((chunk) => chunk.type === "data-compaction" && chunk.data.kind === "trimmed"),
      ).toHaveLength(1)
    })

    // 24,000 Chinese characters are a quarter of the characters a Built-in AI
    // step may carry, and four fifths of the tokens a Free conversation may
    // come to.
    it("compacts a Free conversation on Built-in AI by its tokens, and a paid one later", async () => {
      seed(6, 4_000, {}, "蛙")
      const free = useModel([says("SUMMARY"), says("Answer 7.")], {
        limits: hostedChatLimits("free"),
        builtIn: true,
      })
      await run(submit("question 7"))
      expect(summaryAsked(free.prompts[0])).toBe(true)

      seed(6, 4_000, {}, "蛙")
      const paid = useModel([says("Answer 7.")], {
        limits: hostedChatLimits("pro"),
        builtIn: true,
      })
      const { failure } = await run(submit("question 7"))
      expect(failure).toBeNull()
      expect(paid.prompts).toHaveLength(1)
      expect(summaryAsked(paid.prompts[0])).toBe(false)
    })
  })

  describe("a turn that fails", () => {
    it("keeps the steps that finished, drops what the failed one wrote, and says why", async () => {
      useModel([callsReadPage(), new Error("Rate limit reached")])
      const { chunks, failure, record } = await run(submit("Which frog is the largest?"))

      expect(failure).toMatchObject({ message: "Rate limit reached" })
      expect(record.lastError).toMatchObject({ message: "Rate limit reached" })
      expect(chunks.some((chunk) => chunk.type === "error")).toBe(false)
      expect(chunks.at(-1)?.type).not.toBe("finish")
      // The model's side ends with the page it read.
      expect(roles(record.context)).toEqual(["user", "assistant", "tool"])
      expect(roles(record.messages)).toEqual(["user", "assistant"])
      expect(record.messages[1]!.parts.map((part) => part.type)).toEqual([
        "step-start",
        "reasoning",
        "dynamic-tool",
      ])
    })

    it("goes on from the last step that finished, without running its tools again", async () => {
      useModel([callsReadPage(), new Error("Rate limit reached")])
      await run(submit("Which frog is the largest?"))

      const { prompts } = useModel([says("It is the goliath frog.")])
      const { failure, record, chunks } = await run({
        type: "send",
        chatId: "chat-1",
        trigger: "continue",
      })

      expect(failure).toBeNull()
      expect(state.readPage).toHaveBeenCalledTimes(1)
      expect(roles(prompts[0]!)).toEqual(["system", "user", "assistant", "tool"])
      expect(JSON.stringify(prompts[0])).toContain("sig-1")
      expect(record.lastError).toBeNull()
      // A new answer after the one that was cut off, never a second copy of it.
      expect(roles(record.messages)).toEqual(["user", "assistant", "assistant"])
      expect(record.messages[2]!.id).not.toBe(record.messages[1]!.id)
      expect(chunks[0]).toMatchObject({ type: "start", messageId: record.messages[2]!.id })
      expect(roles(record.context)).toEqual(["user", "assistant", "tool", "assistant"])
    })

    // One of the user's own providers can end a stream with an error of its own
    // in place of throwing: Anthropic's `error` event when it is overloaded,
    // OpenAI's `response.failed`. The AI SDK ends that step like any other.
    it.each<[string, StreamPart[]]>([
      ["and nothing after it", []],
      ["and a finish that says so", [finish("error")]],
    ])("keeps nothing of a step its provider cut off with an error %s", async (_shape, ending) => {
      useModel([
        callsReadPage(),
        [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: "The largest one is the gol" },
          { type: "error", error: new Error("Overloaded") },
          ...ending,
        ],
      ])
      const { failure, record } = await run(submit("Which frog is the largest?"))

      expect(failure).toMatchObject({ message: "Overloaded" })
      // The step that read the page finished. The one cut off did not.
      expect(roles(record.context)).toEqual(["user", "assistant", "tool"])
      expect(JSON.stringify(record.messages)).not.toContain("The largest one is the gol")
      await vi.waitFor(() => expect(mocks.captureFeatureUsed).toHaveBeenCalled())
      expect(mocks.captureFeatureUsed.mock.calls[0]![0]).toMatchObject({ step_count: 1 })

      // Trying again asks the model again, in place of taking the cut-off text for the answer.
      const { prompts } = useModel([says("It is the goliath frog.")])
      const again = await run({ type: "send", chatId: "chat-1", trigger: "continue" })
      expect(again.failure).toBeNull()
      expect(prompts).toHaveLength(1)
      expect(roles(again.record.context)).toEqual(["user", "assistant", "tool", "assistant"])
      expect(JSON.stringify(again.record.context)).toContain("It is the goliath frog.")
    })

    // The call was written out in full, and the error came before its tool ran.
    it("leaves no tool call without a result when a provider's error follows the call", async () => {
      useModel([
        [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: "{}" },
          { type: "error", error: new Error("Overloaded") },
        ],
      ])
      const { failure, record } = await run(submit("Which frog is the largest?"))

      expect(failure).toMatchObject({ message: "Overloaded" })
      expect(state.readPage).not.toHaveBeenCalled()
      expect(roles(record.context)).toEqual(["user"])

      // A provider refuses a conversation that holds a call and no result for it.
      const { prompts } = useModel([says("About 3.3 kg.")])
      const next = await run(submit("How heavy is it?"))
      expect(next.failure).toBeNull()
      expect(roles(prompts[0]!)).toEqual(["system", "user", "user"])
    })

    // The AI SDK runs a step's tools only when the step ends on "stop" or
    // "tool-calls". Built-in AI's limit on a step's output, Gemini's MAX_TOKENS
    // and a gateway with finish reasons of its own end a step otherwise.
    it.each<StepEnd>(["length", "content-filter", "other", "error"])(
      "keeps nothing of a step that ended on %s before its tool call ran",
      async (reason) => {
        useModel([
          [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t1" },
            { type: "text-delta", id: "t1", delta: "Let me read the page." },
            { type: "text-end", id: "t1" },
            { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: "{}" },
            finish(reason),
          ],
        ])
        const { failure, record } = await run(submit("Which frog is the largest?"))

        expect(failure).toMatchObject({ message: "sidePanel.chat.errors.cutOff" })
        expect(state.readPage).not.toHaveBeenCalled()
        expect(roles(record.context)).toEqual(["user"])
        expect(roles(record.messages)).toEqual(["user"])

        const { prompts } = useModel([says("About 3.3 kg.")])
        const next = await run(submit("How heavy is it?"))
        expect(next.failure).toBeNull()
        expect(roles(prompts[0]!)).toEqual(["system", "user", "user"])
      },
    )

    // The second call's input was cut off with the answer. The SDK answers
    // that call with an error itself, and leaves the first without a result.
    it("keeps nothing of a step cut off between two tool calls", async () => {
      useModel([
        [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: "{}" },
          { type: "tool-call", toolCallId: "call_2", toolName: "read_page", input: '{"part":' },
          finish("length"),
        ],
      ])
      const { failure, record } = await run(submit("Read the first two parts"))

      expect(failure).toMatchObject({ message: "sidePanel.chat.errors.cutOff" })
      expect(state.readPage).not.toHaveBeenCalled()
      expect(roles(record.context)).toEqual(["user"])
    })

    // What Built-in AI's model makes of a stream of the server's that ended
    // with no finish for the step.
    it("says that the answer was cut off when the model's stream ends as one, with the id to report", async () => {
      const requestId = "0f8e7d6c-5b4a-4c3d-9e2f-1a0b9c8d7e6f"
      // One part a read: an error at once would take the parts not yet read with it.
      const parts: StreamPart[] = [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "The largest one is the gol" },
      ]
      useModel([
        () =>
          new ReadableStream<StreamPart>({
            pull(controller) {
              const part = parts.shift()
              if (part) controller.enqueue(part)
              else {
                controller.error(
                  Object.assign(new ChatAnswerCutOffError("the stream ended with no finish"), {
                    builtInAiRequestId: requestId,
                  }),
                )
              }
            },
          }),
      ])
      const { failure, record } = await run(submit("Which frog is the largest?"))

      expect(failure).toMatchObject({
        message: "sidePanel.chat.errors.cutOff",
        builtInAiRequestId: requestId,
      })
      expect(roles(record.context)).toEqual(["user"])
      expect(roles(record.messages)).toEqual(["user"])
    })

    // "interrupted" is what the providers' packages, and Built-in AI's server
    // after the answer's first words, make of a stream that ended before the
    // provider had said it was done.
    it.each<StepEnd>(["error", "interrupted"])(
      "fails a step whose answer broke off with nothing said of why (%s)",
      async (reason) => {
        useModel([
          [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t1" },
            { type: "text-delta", id: "t1", delta: "The largest one is the gol" },
            { type: "text-end", id: "t1" },
            finish(reason),
          ],
        ])
        const { failure, record } = await run(submit("Which frog is the largest?"))

        expect(failure).toMatchObject({ message: "sidePanel.chat.errors.cutOff" })
        expect(roles(record.context)).toEqual(["user"])
        expect(roles(record.messages)).toEqual(["user"])

        const { prompts } = useModel([says("It is the goliath frog.")])
        const again = await run({ type: "send", chatId: "chat-1", trigger: "continue" })
        expect(again.failure).toBeNull()
        expect(prompts).toHaveLength(1)
      },
    )

    // An error part is not always a stream's last word: a chunk the provider's
    // package could not read comes as one, and the answer goes on to its end.
    // The SDK then runs the step's tools, and would run the next step too.
    it("keeps a step whose tools ran though its provider sent an error, and ends the turn there", async () => {
      const { prompts } = useModel([
        [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: "{}" },
          { type: "error", error: new Error("Unknown event") },
          finish("tool-calls"),
        ],
        says("Not asked for: the turn has failed."),
      ])
      const { failure, record } = await run(submit("Which frog is the largest?"))

      expect(failure).toMatchObject({ message: "Unknown event" })
      expect(state.readPage).toHaveBeenCalledTimes(1)
      expect(prompts).toHaveLength(1)
      expect(roles(record.context)).toEqual(["user", "assistant", "tool"])
      // The panel keeps the call with what it returned.
      expect(JSON.stringify(record.messages.at(-1))).toContain("The goliath frog is the largest")

      // Trying again goes on from what the tool returned. It does not run it again.
      const retried = useModel([says("It is the goliath frog.")])
      const again = await run({ type: "send", chatId: "chat-1", trigger: "continue" })
      expect(again.failure).toBeNull()
      expect(state.readPage).toHaveBeenCalledTimes(1)
      expect(roles(retried.prompts[0]!)).toEqual(["system", "user", "assistant", "tool"])
    })

    // The failed answer's tool results stay at the end for trying again. A new
    // message straight after them would be one more part of that answer: the
    // model would go on reading in place of answering it.
    it("ends the failed answer before a new message is sent after it", async () => {
      useModel([callsReadPage(), new Error("Quota used up")])
      await run(submit("Which frog is the largest?"))
      expect(roles(stored().context)).toEqual(["user", "assistant", "tool"])

      const { prompts } = useModel([says("About 3.3 kg.")])
      const { failure, record } = await run(submit("How heavy is it?"))

      expect(failure).toBeNull()
      expect(roles(prompts[0]!)).toEqual([
        "system",
        "user",
        "assistant",
        "tool",
        "assistant",
        "user",
      ])
      expect(prompts[0]![4]).toMatchObject({
        role: "assistant",
        content: [{ type: "text", text: expect.stringContaining("before it was finished") }],
      })
      // What the failed answer had read and thought goes back as it was.
      expect(JSON.stringify(prompts[0])).toContain("sig-1")
      expect(roles(record.context)).toEqual([
        "user",
        "assistant",
        "tool",
        "assistant",
        "user",
        "assistant",
      ])
      // The panel shows no such line.
      expect(JSON.stringify(record.messages)).not.toContain("before it was finished")
    })

    it("says so when no model is set, and keeps the question", async () => {
      state.chatModel = undefined
      const { resolveChatModel } = await import("../model")
      vi.mocked(resolveChatModel).mockRejectedValueOnce(new Error("Choose a model"))
      const { failure, record, chunks } = await run(submit("Hello"))

      expect(failure).toMatchObject({ message: "Choose a model" })
      expect(chunks).toEqual([])
      expect(roles(record.messages)).toEqual(["user"])
      expect(roles(record.context)).toEqual(["user"])
    })

    // The model menu grays such a model out, but a plan can end, or a model move
    // up a tier, after it was chosen: the failure has to show the way past.
    it("offers the upgrade when the plan does not include the model", async () => {
      useModel([new BackgroundStreamError("HOSTED_AI_TIER_RESTRICTED", "Ultra plan required")])
      const { failure } = await run(submit("Hello"))
      expect(failure).toMatchObject({
        message: "Ultra plan required",
        action: {
          label: "action.upgrade",
          url: expect.stringContaining("/pricing?entry=extension_upgrade&feature=chat"),
        },
      })
    })

    it("passes on what a failure says the user can do", async () => {
      const action = { label: "Log in", url: "https://readfrog.app/log-in" }
      useModel([new BackgroundStreamError("UNAUTHORIZED", "Sign in first", { action })])
      const { failure } = await run(submit("Hello"))
      expect(failure).toMatchObject({ message: "Sign in first", action })
    })

    it("sends a step again without reasoning when the provider refuses the reasoning it is given back", async () => {
      useModel([callsReadPage(), says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))

      const refusal = new Error(
        "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.",
      )
      const { prompts } = useModel([refusal, says("About 3.3 kg.")])
      const { failure, record } = await run(submit("How heavy is it?"))

      expect(failure).toBeNull()
      expect(hasReasoning(prompts[0])).toBe(true)
      expect(hasReasoning(prompts[1])).toBe(false)
      expect(hasReasoning(record.context)).toBe(false)
      expect(roles(record.messages)).toEqual(["user", "assistant", "user", "assistant"])
    })

    it("learns the limit of a provider that says the conversation is too long, and compacts to it", async () => {
      seed(4, 2_800)
      const tooLong = new Error(
        "This model's maximum context length is 4096 tokens. However, your messages resulted in 4200 tokens.",
      )
      // The conversation fits the 80,000 tokens assumed of the user's own provider.
      const { prompts } = useModel([tooLong, says("SUMMARY"), says("A new answer.")])
      const { failure, record } = await run(submit("question 5"))

      expect(failure).toBeNull()
      expect(record.tokenLimit).toEqual({ model: "test-model", tokens: expect.any(Number) })
      expect(record.tokenLimit!.tokens).toBeGreaterThan(1_500)
      expect(record.tokenLimit!.tokens).toBeLessThan(3_000)
      expect(JSON.stringify(prompts[2])).toContain("[Summary of the conversation so far]\\nSUMMARY")
      expect(JSON.stringify(prompts[2]).length).toBeLessThan(JSON.stringify(prompts[0]).length / 2)
      // The four turns were twice the limit that was learned: the summary was
      // asked for with the last of them alone.
      expect(JSON.stringify(prompts[1])).not.toContain("answer 1 ")
      expect(savedMarkers(record.messages.at(-1))).toEqual(["trimmed", "summary"])
    })

    it("keeps to a learned limit on the model it was learned of, and not on another", async () => {
      const tokenLimit = { model: "small-model", tokens: 2_000 }
      seed(4, 2_800, { tokenLimit })
      const small = useModel([says("SUMMARY"), says("A new answer.")], { key: "small-model" })
      await run(submit("question 5"))
      expect(small.prompts[0]!.at(-1)).toMatchObject({
        content: [{ type: "text", text: SUMMARY_INSTRUCTION }],
      })

      // The same conversation on a model with room for all of it.
      seed(4, 2_800, { tokenLimit })
      const large = useModel([says("A new answer.")], { key: "large-model" })
      const { failure, record } = await run(submit("question 5"))
      expect(failure).toBeNull()
      expect(JSON.stringify(large.prompts[0])).toContain("answer 1 ")
      // Still there for when the conversation goes back to the small one.
      expect(record.tokenLimit).toEqual(tokenLimit)
    })

    it("does not keep a limit that did not get the step through", async () => {
      seed(4, 2_800)
      const tooLong = new Error("This model's maximum context length is 4096 tokens.")
      useModel(Array.from({ length: 8 }, () => tooLong))
      const { failure, record } = await run(submit("question 5"))

      expect(failure).not.toBeNull()
      expect(record.tokenLimit).toBeNull()
    })

    // A provider that is throttling says "too many tokens" as well: cutting
    // the conversation for it would lose turns and help nothing.
    it("leaves the conversation as it is when the provider is only throttling", async () => {
      seed(4, 2_800)
      const before = structuredClone(stored().context)
      const throttled = Object.assign(
        new Error("Too many tokens, please wait before trying again."),
        { name: "AI_APICallError", statusCode: 429 },
      )
      const { prompts } = useModel([throttled, says("unused")])
      const { failure, record } = await run(submit("question 5"))

      expect(failure).toMatchObject({ message: expect.stringContaining("Too many tokens") })
      expect(prompts).toHaveLength(1)
      expect(record.tokenLimit).toBeNull()
      expect(record.context.slice(0, before.length)).toEqual(before)
    })

    it("counts the steps of a turn across a step that was sent again", async () => {
      const reads = (from: number, count: number) =>
        Array.from({ length: count }, (_, index) => callsReadPage(`call_${from + index}`))
      const refusal = new Error("The block is bound to a different conversation.")
      const { prompts } = useModel([...reads(1, 20), refusal, ...reads(21, 20)])
      const { failure } = await run(submit("Read all of it"))

      expect(failure).toBeNull()
      // 20 steps, the one that was refused, and the 10 that were left of 30.
      expect(prompts).toHaveLength(31)
      await vi.waitFor(() => expect(mocks.captureFeatureUsed).toHaveBeenCalled())
      expect(mocks.captureFeatureUsed.mock.calls[0]![0]).toMatchObject({ step_count: 30 })
    })

    // The thirtieth step called a tool, and the turn ends there without a failure.
    it("ends an answer that took every step a turn may before the next message", async () => {
      const reads = Array.from({ length: 30 }, (_, index) => callsReadPage(`call_${index + 1}`))
      useModel(reads)
      const first = await run(submit("Read all of it"))
      expect(first.failure).toBeNull()
      expect(roles(first.record.context).at(-1)).toBe("tool")

      const { prompts } = useModel([says("Here is what I read.")])
      await run(submit("What did you read?"))

      expect(roles(prompts[0]!).slice(-3)).toEqual(["tool", "assistant", "user"])
      expect(JSON.stringify(prompts[0]!.at(-2))).toContain("before it was finished")
    })

    it("gives up after the step was refused again and again", async () => {
      const refusal = new Error("The block is bound to a different conversation.")
      useModel([refusal, refusal, refusal])
      const { failure } = await run(submit("Hello"))
      expect(failure).toMatchObject({ message: "The block is bound to a different conversation." })
    })
  })

  it("keeps what was written when the user stops, for the model to know of", async () => {
    const abort = new AbortController()
    useModel([
      (signal) =>
        new ReadableStream<StreamPart>({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] })
            controller.enqueue({ type: "text-start", id: "t1" })
            controller.enqueue({ type: "text-delta", id: "t1", delta: "The goliath frog is" })
            signal?.addEventListener("abort", () => controller.error(signal.reason))
            // Stopped once the panel has the words.
            setTimeout(() => abort.abort(), 20)
          },
        }),
    ])
    const { chunks, failure, record } = await run(
      submit("Which frog is the largest?"),
      abort.signal,
    )

    expect(failure).toBeNull()
    expect(chunks.at(-1)).toMatchObject({ type: "abort" })
    expect(record.lastError).toBeNull()
    expect(record.context.at(-1)).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "The goliath frog is" }],
    })
    expect(JSON.stringify(record.messages.at(-1))).toContain("The goliath frog is")
  })

  // What a tool did before the stop is done: a note that was saved stays
  // saved, and the model has to know of it in the turns that follow.
  it("keeps the tool calls a stopped step had made, for the model to know what was done", async () => {
    const abort = new AbortController()
    state.readPage = vi.fn<ReadPage>(async (input) => {
      if ((input as { part?: number }).part !== 2) return "Part 1 of the page."
      // Stopped while this call is still running.
      setTimeout(() => abort.abort(), 20)
      return await new Promise<string>(() => {})
    })
    useModel([
      [
        { type: "stream-start", warnings: [] },
        { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: "{}" },
        { type: "tool-call", toolCallId: "call_2", toolName: "read_page", input: '{"part":2}' },
        finish("tool-calls"),
      ],
    ])
    const { chunks, failure, record } = await run(submit("Read it all"), abort.signal)

    expect(failure).toBeNull()
    expect(chunks.at(-1)).toMatchObject({ type: "abort" })
    expect(roles(record.context)).toEqual(["user", "assistant", "tool", "assistant"])
    expect(record.context[1]).toMatchObject({
      content: [
        { type: "tool-call", toolCallId: "call_1", input: {} },
        { type: "tool-call", toolCallId: "call_2", input: { part: 2 } },
      ],
    })
    expect(record.context[2]).toMatchObject({
      content: [
        { toolCallId: "call_1", output: { type: "text", value: "Part 1 of the page." } },
        {
          toolCallId: "call_2",
          output: { type: "error-text", value: expect.stringContaining("stopped") },
        },
      ],
    })

    // The next turn sends it as it sends any turn that is over.
    const next = useModel([says("Only the first part.")])
    const second = await run(submit("What did you read?"))
    expect(second.failure).toBeNull()
    expect(roles(next.prompts[0]!)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
    ])
    expect(JSON.stringify(next.prompts[0])).toContain("Part 1 of the page.")
  })

  // The step that read the page is over and saved, and the next has written
  // nothing: left there, the conversation ends on a tool's result, and a model
  // sent the user's next message after it goes on with the turn that was stopped.
  it.each<[string, StreamPart[]]>([
    ["before the next step begins", []],
    [
      "while the next step is still thinking",
      [
        { type: "stream-start", warnings: [] },
        { type: "reasoning-start", id: "r2" },
        { type: "reasoning-delta", id: "r2", delta: "Now the second part." },
      ],
    ],
  ])("ends the turn when the user stops %s", async (_when, written) => {
    const abort = new AbortController()
    useModel([
      callsReadPage(),
      (signal) =>
        new ReadableStream<StreamPart>({
          start(controller) {
            for (const part of written) controller.enqueue(part)
            signal?.addEventListener("abort", () => controller.error(signal.reason))
            setTimeout(() => abort.abort(), 20)
          },
        }),
    ])
    const { chunks, failure, record } = await run(submit("Read it all"), abort.signal)

    expect(failure).toBeNull()
    expect(chunks.at(-1)).toMatchObject({ type: "abort" })
    expect(roles(record.context)).toEqual(["user", "assistant", "tool", "assistant"])
    // The step that finished is kept as the provider answered it.
    expect(hasReasoning(record.context[1])).toBe(true)
    expect(record.context.at(-1)).toEqual({
      role: "assistant",
      content: [{ type: "text", text: expect.stringContaining("stopped") }],
    })

    const next = useModel([says("Only the first part.")])
    const second = await run(submit("What did you read?"))
    expect(second.failure).toBeNull()
    expect(roles(next.prompts[0]!)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
    ])
  })

  it("leaves a question as it is when the user stops before its answer begins", async () => {
    const abort = new AbortController()
    useModel([
      (signal) =>
        new ReadableStream<StreamPart>({
          start(controller) {
            signal?.addEventListener("abort", () => controller.error(signal.reason))
            setTimeout(() => abort.abort(), 20)
          },
        }),
    ])
    const { failure, record } = await run(submit("Which frog is the largest?"), abort.signal)

    expect(failure).toBeNull()
    expect(roles(record.context)).toEqual(["user"])
  })

  // The tools would come back as none, and a turn that went on would take that
  // for a changed tool list: reasoning removed, and saved so.
  it("leaves the conversation as it is when the user stops while the tools are listed", async () => {
    seed(1, 10, { fingerprint: "the fingerprint of the turn before" })
    const abort = new AbortController()
    state.listTools = (signal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => resolve([]))
        setTimeout(() => abort.abort(), 20)
      })
    const { prompts } = useModel([says("Not asked for: the turn was stopped.")])
    const { chunks, failure, record } = await run(submit("And the smallest?"), abort.signal)

    expect(failure).toBeNull()
    expect(prompts).toHaveLength(0)
    expect(chunks.at(-1)?.type).toBe("abort")
    expect(roles(record.context)).toEqual(["user", "assistant", "user"])
    expect(hasReasoning(record.context)).toBe(true)
    expect(record.fingerprint).toBe("the fingerprint of the turn before")
  })

  describe("the tab an answer reads", () => {
    const ASKED_ABOUT = { title: "Frogs", url: "https://example.com/frogs" }

    it("is the one a new message was sent from, read as it is", async () => {
      useModel([says("Hi.")])
      const { record } = await run(submit("Hello"))
      expect(createPageTools).toHaveBeenLastCalledWith({ tabId: 7, expected: null })
      expect(record.tabId).toBe(7)
    })

    // The panel may be beside another tab by then, or the tab on another page.
    it("is still that one when the answer is started again, and only while it shows the message's page", async () => {
      useModel([callsReadPage(), new Error("Rate limit reached")])
      await run(submit("Which frog is the largest?"))

      useModel([says("It is the goliath frog.")])
      await run({ type: "send", chatId: "chat-1", trigger: "continue" })
      expect(createPageTools).toHaveBeenLastCalledWith({ tabId: 7, expected: ASKED_ABOUT })

      useModel([says("The goliath frog.")])
      await run({ type: "send", chatId: "chat-1", trigger: "regenerate-message" })
      expect(createPageTools).toHaveBeenLastCalledWith({ tabId: 7, expected: ASKED_ABOUT })
    })

    it("is none for a message sent without its page, whatever is open when it is answered again", async () => {
      useModel([says("Hi.")])
      await run({
        type: "send",
        chatId: "chat-1",
        trigger: "submit-message",
        message: { id: "u1", role: "user", parts: [{ type: "text", text: "Hello" }] },
        tabId: null,
      })

      useModel([says("Hello.")])
      await run({ type: "send", chatId: "chat-1", trigger: "regenerate-message" })
      expect(createPageTools).toHaveBeenLastCalledWith({ tabId: null, expected: null })
    })
  })

  it("answers the last question again without its earlier answer", async () => {
    useModel([callsReadPage(), says("It is the goliath frog.")])
    await run(submit("Which frog is the largest?", "u1"))
    useModel([says("About 3.3 kg.")])
    await run(submit("How heavy is it?", "u2"))

    const { prompts } = useModel([says("Up to 3.3 kilograms.")])
    const { record } = await run({
      type: "send",
      chatId: "chat-1",
      trigger: "regenerate-message",
    })

    expect(roles(prompts[0]!)).toEqual(["system", "user", "assistant", "tool", "assistant", "user"])
    expect(JSON.stringify(prompts[0])).not.toContain("About 3.3 kg.")
    // Only the end changed, so the first turn's thinking goes back as it was.
    expect(JSON.stringify(prompts[0])).toContain("sig-1")
    expect(record.messages.map((message) => message.id).slice(0, 3)).toEqual([
      "u1",
      record.messages[1]!.id,
      "u2",
    ])
    expect(JSON.stringify(record.messages.at(-1))).toContain("Up to 3.3 kilograms.")
    expect(JSON.stringify(record.messages)).not.toContain("About 3.3 kg.")
  })

  it("takes only the parts of a user's message it knows", async () => {
    useModel([says("Hi.")])
    const request = submit("Hello")
    ;(request as { message: ChatUIMessage }).message.parts.push({
      type: "file",
      mediaType: "text/html",
      url: "data:text/html,<p>x</p>",
    })
    const { record } = await run(request)
    expect(record.messages[0]!.parts.map((part) => part.type)).toEqual(["text", "data-page"])
  })

  describe("the turn's usage event", () => {
    const reported = async () => {
      await vi.waitFor(() => expect(mocks.captureFeatureUsed).toHaveBeenCalled())
      return mocks.captureFeatureUsed.mock.calls[0]![0]
    }

    it("says what ran the turn and how much it took", async () => {
      useModel([callsReadPage(), says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))

      expect(await reported()).toMatchObject({
        feature: "chat",
        surface: "side_panel",
        provider: "openai",
        backend_kind: "llm",
        outcome: "success",
        step_count: 2,
        tool_call_count: 1,
        latency_ms: expect.any(Number),
      })
      expect(mocks.captureFeatureUsed).toHaveBeenCalledTimes(1)
      expect(mocks.recordActiveDay).toHaveBeenCalledTimes(1)
    })

    it("says why a turn failed, and does not count it as a day of use", async () => {
      useModel([new BackgroundStreamError("HOSTED_AI_QUOTA_EXHAUSTED", "Out of quota")])
      await run(submit("Hello"))

      expect(await reported()).toMatchObject({
        feature: "chat",
        outcome: "failure",
        failure_reason: "quota_exceeded",
        step_count: 0,
        tool_call_count: 0,
      })
      expect(mocks.recordActiveDay).not.toHaveBeenCalled()
    })

    it("reports nothing for a turn that had nothing left to answer", async () => {
      useModel([says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))
      await reported()
      mocks.captureFeatureUsed.mockClear()

      const { chunks } = await run({ type: "send", chatId: "chat-1", trigger: "continue" })
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(mocks.captureFeatureUsed).not.toHaveBeenCalled()
      // No start either: it would open an empty answer in the panel.
      expect(chunks.map((chunk) => chunk.type)).toEqual(["finish"])
    })
  })
})

describe("the conversation the model is sent", () => {
  it("has the system prompt first and the same for every step", async () => {
    const { prompts } = useModel([callsReadPage(), says("Done.")])
    await run(submit("Read it"))
    for (const prompt of prompts) {
      expect(prompt[0]).toEqual({ role: "system", content: chatSystemPrompt(["read_page"]) })
    }
  })

  // Told only that it has no notebook tools, the model tells a user who is
  // signed in to sign in.
  it("tells the model when the notebook tools could not be listed, which is not being signed out", async () => {
    state.listTools = async () => null
    const { prompts } = useModel([says("Their server cannot be reached just now.")])
    await run(submit("Save this word"))

    const system = chatSystemPrompt(["read_page"], { notebooksUnreachable: true })
    expect(prompts[0]![0]).toEqual({ role: "system", content: system })
    expect(system).not.toBe(chatSystemPrompt(["read_page"]))
  })

  it("tells the model to create a first notebook only when it has the tool for it", async () => {
    const { createNotebookTools } = await import("../notebook-tools")
    const { prompts } = useModel([says("Saved."), says("Saved.")])

    await run(submit("Save this word"))
    expect(prompts[0]![0]).toMatchObject({
      content: expect.stringContaining("You cannot create a notebook"),
    })

    vi.mocked(createNotebookTools).mockReturnValueOnce({
      create_notebase: dynamicTool({
        description: "Create a notebase.",
        inputSchema: jsonSchema({ type: "object", properties: {} }),
        execute: async () => ({ text: "{}" }),
      }),
    })
    await run(submit("And this one"))
    const system = (prompts[1]![0] as { content: string }).content
    expect(system).toContain("create one first with create_notebase")
    expect(system).not.toContain("You cannot create a notebook")
  })

  it("is saved after every step, so a turn cut off is not lost", async () => {
    const snapshots: ModelMessage[][] = []
    state.readPage = vi.fn<ReadPage>(async () => {
      snapshots.push(structuredClone(stored().context))
      return "page"
    })
    useModel([callsReadPage("call_1"), callsReadPage("call_2"), says("Done.")])
    await run(submit("Read it twice"))
    // While the second step's tool ran, the first step was already saved.
    expect(roles(snapshots[0]!)).toEqual(["user"])
    expect(roles(snapshots[1]!)).toEqual(["user", "assistant", "tool"])
  })
})
