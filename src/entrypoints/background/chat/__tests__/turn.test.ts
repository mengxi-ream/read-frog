import type { LLMProviderConfig } from "@read-frog/providers"
import type { LanguageModelV4 } from "../hosted-model"
import type { ChatModel } from "../model"
import type { ChatToolEntry } from "../tools"
import type { ContextLimits } from "@/utils/chat/budget"
import type { ChatStepImage } from "@/utils/chat/images"
import type { ChatConversationRecord } from "@/utils/chat/store"
import type {
  ChatCompactionData,
  ChatSendRequest,
  ChatUIMessage,
  ChatUIMessageChunk,
} from "@/utils/chat/types"
import { DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { getLanguageModelForConfig } from "@read-frog/providers/ai-sdk"
import { isStepCount, streamText } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { bytesToBase64 } from "@/utils/base64"
import { SUMMARY_INSTRUCTION } from "@/utils/chat/compaction"
import { CLEARED_RESULT_NOTE } from "@/utils/chat/context"
import {
  DECLINED_CALL_NOTE,
  INTERRUPTED_CALL_NOTE,
  NOT_RUN_CALL_NOTE,
  STOPPED_CALL_NOTE,
  STOPPED_NOT_RUN_CALL_NOTE,
} from "@/utils/chat/endings"
import { LEFT_OUT_IMAGE_NOTES } from "@/utils/chat/images"
import { toUserModelMessage } from "@/utils/chat/page-context"
import { ChatContextOverflowError, ChatStepTooLargeError } from "@/utils/chat/recovery"
import { createConversationRecord } from "@/utils/chat/store"
import { chatSystemPrompt } from "@/utils/chat/system-prompt"
import { estimateTokens } from "@/utils/chat/tokens"
import { BackgroundStreamError } from "../../background-stream"
import { createActionTools } from "../action-tools"
import { createPageTools } from "../page-tools"
import { toToolSet } from "../tools"
import { readSettledConversation, startChatTurn } from "../turn"

type StreamPart =
  Awaited<ReturnType<LanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer Chunk>
    ? Chunk
    : never
type Prompt = Parameters<LanguageModelV4["doStream"]>[0]["prompt"]
type Part = ChatUIMessage["parts"][number]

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
  /** The notebook tools a turn is given, as entries; none unless a test sets them. */
  notebookTools: [] as ChatToolEntry[],
  /** What the user chose for the tools. */
  choices: {} as Record<string, "allow" | "ask" | "off">,
  /** The images kept in this browser, by id, as a step sends them. */
  images: new Map<string, unknown>(),
  /** The tools that reach the web; none unless a test sets them, so a step's size is the page tool's. */
  webTools: [] as ChatToolEntry[],
}))

vi.mock("@/utils/chat/image-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/chat/image-store")>()),
  readStepImages: vi.fn<(ids: readonly string[]) => Promise<Map<string, unknown>>>(
    async (ids) =>
      new Map(
        ids.flatMap((id) => (state.images.has(id) ? [[id, state.images.get(id)] as const] : [])),
      ),
  ),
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

vi.mock("@/utils/feature-active-days", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/feature-active-days")>()),
  recordFeatureActiveDay: mocks.recordActiveDay,
}))

vi.mock("../model", () => ({
  resolveChatModel: vi.fn<() => Promise<unknown>>(async () => {
    if (state.chatModel instanceof Error) throw state.chatModel
    return state.chatModel
  }),
}))

vi.mock("../web-tools", () => ({
  createWebTools: vi.fn<() => ChatToolEntry[]>(() => state.webTools),
}))

// None, so that a step's size is the page tool's.
vi.mock("../action-tools", () => ({
  createActionTools: vi.fn<() => ChatToolEntry[]>(() => []),
}))

vi.mock("../notebook-tools", () => ({
  listNotebookTools: vi.fn<(signal: AbortSignal) => Promise<unknown[] | null>>(async (signal) =>
    state.listTools ? await state.listTools(signal) : [],
  ),
  createNotebookTools: vi.fn<() => unknown[]>(() => state.notebookTools),
}))

vi.mock("../tool-permissions", () => ({
  readToolPermissionChoices: vi.fn<() => Promise<unknown>>(async () => state.choices),
}))

vi.mock("../badge", () => ({ refreshChatBadge: vi.fn<() => Promise<void>>(async () => {}) }))

vi.mock("../call-preview", () => ({
  previewCall: vi.fn<(name: string, input: unknown) => Promise<unknown>>(async (name, input) => ({
    args: [{ name, value: JSON.stringify(input) }],
  })),
}))

const READ_PAGE_SCHEMA = { type: "object", properties: {}, additionalProperties: true } as const

vi.mock("../page-tools", () => ({
  createPageReader: vi.fn<() => unknown>(() => ({})),
  createPageTools: vi.fn<() => ChatToolEntry[]>(() => [
    {
      name: "read_page",
      effect: "read",
      description: "Read the page.",
      inputSchema: { type: "object", properties: {}, additionalProperties: true },
      run: async (args) => ({ text: await state.readPage(args) }),
    },
  ]),
}))

/** What a step's model says it counted. A provider that counts nothing says so with no totals. */
interface Counted {
  input: number
  /** All of the output, the thinking in it included. */
  output: number
}

const usageOf = (counted: Counted | undefined) => ({
  inputTokens: {
    total: counted?.input,
    noCache: counted?.input,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: counted?.output, text: counted?.output, reasoning: undefined },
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

/** A step that thinks, then calls read_page, once for each id. */
const callsReadPage = (
  ids: string | string[] = "call_1",
  signature = SIGNATURE,
  counted?: Counted,
): StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "reasoning-start", id: "r1" },
  { type: "reasoning-delta", id: "r1", delta: "I should read the page." },
  { type: "reasoning-end", id: "r1", providerMetadata: signature },
  ...[ids].flat().map((id): StreamPart => ({
    type: "tool-call",
    toolCallId: id,
    toolName: "read_page",
    input: "{}",
  })),
  finish("tool-calls", counted),
]

/** A step that answers, ending as `end` says. */
const says = (text: string, end: StepEnd = "stop", counted?: Counted): StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: text },
  { type: "text-end", id: "t1" },
  finish(end, counted),
]

type Step = StreamPart[] | Error | ((signal: AbortSignal | undefined) => ReadableStream<StreamPart>)

/** A step that writes `parts` and then waits, until the turn is stopped. */
const hangsAfter =
  (parts: StreamPart[]): Step =>
  (signal) =>
    new ReadableStream<StreamPart>({
      start(controller) {
        for (const part of parts) controller.enqueue(part)
        signal?.addEventListener("abort", () =>
          controller.error(new DOMException("The turn was stopped", "AbortError")),
        )
      },
    })

/** A model that plays `steps` in order, one a call, and keeps what each call was sent. */
function scriptModel(steps: Step[]) {
  const queue = [...steps]
  const prompts: Prompt[] = []
  /** The names of the tools each call was given. */
  const toolNames: string[][] = []
  const model = new MockLanguageModelV4({
    provider: "test",
    modelId: "test-model",
    doStream: async (options) => {
      prompts.push(structuredClone(options.prompt))
      toolNames.push((options.tools ?? []).map((tool) => tool.name))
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
  return { model, prompts, toolNames }
}

function useModel(
  steps: Step[],
  options: { limits?: ContextLimits; key?: string; imageInput?: boolean } = {},
) {
  const scripted = scriptModel(steps)
  state.chatModel = {
    model: scripted.model,
    name: "Test model",
    instructions: (system) => system,
    settings: {},
    limits: options.limits ?? { tokens: 80_000 },
    imageInput: options.imageInput ?? false,
    imageFamily: "claude",
    key: options.key ?? "test-model",
    builtIn: false,
    provider: { provider: "openai", backend_kind: "llm" },
  } satisfies ChatModel
  return scripted
}

const SYSTEM = chatSystemPrompt(["read_page"])
/** What every step carries besides the conversation: the system prompt and the tools. */
const BASE_TOKENS =
  estimateTokens(SYSTEM) +
  estimateTokens(
    JSON.stringify([
      { name: "read_page", description: "Read the page.", inputSchema: READ_PAGE_SCHEMA },
    ]),
  )
/** The token limit at which a conversation of `tokens` is `fraction` full. */
const limitFor = (fraction: number, tokens: number): ContextLimits => ({
  tokens: Math.round((BASE_TOKENS + tokens) / fraction),
})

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
const goOn: ChatSendRequest = { type: "send", chatId: "chat-1", trigger: "continue" }
const answerAgain: ChatSendRequest = {
  type: "send",
  chatId: "chat-1",
  trigger: "regenerate-message",
}

/** Starts a turn and reads it: `chunks` fills as it runs, and `done` resolves when it is over. */
function start(request: ChatSendRequest, signal = new AbortController().signal) {
  const chunks: ChatUIMessageChunk[] = []
  const done = (async () => {
    const turn = await startChatTurn(request, signal)
    const reader = turn.stream.getReader()
    for (;;) {
      const { done: over, value } = await reader.read()
      if (over) break
      // As the run registry reads it: a copy of each chunk as it was sent.
      chunks.push(structuredClone(value))
    }
  })()
  return { chunks, done }
}

async function run(request: ChatSendRequest, signal?: AbortSignal) {
  const { chunks, done } = start(request, signal)
  await done
  return { chunks, record: stored() }
}

function stored(): ChatConversationRecord {
  return state.records.get("chat-1") as ChatConversationRecord
}

const lastAnswer = () => stored().messages.at(-1)!
const partTypes = (message: ChatUIMessage) => message.parts.map((part) => part.type)
const recordsOf = (message: ChatUIMessage): ChatCompactionData[] =>
  message.parts.flatMap((part) => (part.type === "data-compaction" ? [part.data] : []))
const hasReasoning = (value: unknown) => JSON.stringify(value).includes('"reasoning"')
/** The line that stands for a large tool result once a record has left it out. */
const LEFT_OUT = CLEARED_RESULT_NOTE
const toolResultsIn = (prompt: Prompt): string[] =>
  prompt.flatMap((message) =>
    message.role === "tool"
      ? message.content.flatMap((part) =>
          part.type === "tool-result" &&
          (part.output.type === "text" || part.output.type === "error-text")
            ? [part.output.value]
            : [],
        )
      : [],
  )
/** The text of the last message a step was sent. */
const lastTextOf = (prompt: Prompt): string => {
  const last = prompt.at(-1)!
  return typeof last.content === "string"
    ? last.content
    : last.content.map((part) => (part.type === "text" ? part.text : "")).join("")
}

/** A conversation that already holds `turns` turns, each answered in `tokens` tokens of text. */
function seed(turns: number, tokens: number) {
  const record = createConversationRecord("chat-1")
  for (let index = 1; index <= turns; index++) {
    record.messages.push(
      { ...userMessage(`u${index}`, `question ${index}`), metadata: { tabId: 7 } },
      {
        id: `a${index}`,
        role: "assistant",
        metadata: { turn: { status: "done" } },
        parts: [
          { type: "step-start" },
          { type: "text", text: `answer ${index} `.padEnd(tokens * 3, "x"), state: "done" },
        ],
      },
    )
  }
  state.records.set("chat-1", record)
}

const page = (tokens: number) => "frog ".repeat(Math.ceil((tokens * 3) / 5))

beforeEach(() => {
  mocks.captureFeatureUsed.mockClear()
  mocks.recordActiveDay.mockClear()
  vi.mocked(createPageTools).mockClear()
  state.records.clear()
  state.readPage = vi.fn<ReadPage>(async () => "The goliath frog is the largest frog.")
  state.listTools = undefined
  state.images.clear()
  state.notebookTools = []
  state.choices = {}
  state.webTools = []
})

describe("startChatTurn", () => {
  describe("a turn that ends whole", () => {
    it("runs the tool loop and streams it as one answer", async () => {
      const { prompts } = useModel([callsReadPage(), says("It is the goliath frog.")])
      const { chunks, record } = await run(submit("Which frog is the largest?"))

      expect(state.readPage).toHaveBeenCalledTimes(1)
      const answer = record.messages[1]!
      expect(chunks[0]).toEqual({
        type: "start",
        messageId: answer.id,
        messageMetadata: { turn: { status: "running" } },
      })
      expect(chunks[1]).toEqual({
        type: "message-metadata",
        messageMetadata: { model: "Test model" },
      })
      expect(chunks.at(-1)).toEqual({
        type: "finish",
        messageMetadata: { turn: { status: "done" } },
      })
      expect(
        chunks.filter((chunk) => chunk.type === "start" || chunk.type === "finish"),
      ).toHaveLength(2)
      expect(chunks.map((chunk) => chunk.type)).toEqual(
        expect.arrayContaining([
          "reasoning-delta",
          "tool-input-available",
          "tool-output-available",
          "text-delta",
        ]),
      )
      // The second call was sent the page.
      expect(toolResultsIn(prompts[1]!)).toEqual(["The goliath frog is the largest frog."])
    })

    // The web tools say so themselves when the user has the web off: the tools,
    // and the system prompt with them, are the same either way.
    it("gives its model the tools that reach the web, with the page's and the notebooks'", async () => {
      state.webTools = [
        {
          name: "read_url",
          effect: "read",
          description: "Read a web page.",
          inputSchema: { type: "object", properties: {}, additionalProperties: true },
          run: async () => ({ text: "" }),
        },
      ]
      const { toolNames, prompts } = useModel([says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))
      expect(toolNames[0]).toEqual(["read_page", "read_url"])
      expect(JSON.stringify(prompts[0]![0])).toContain("## The web")
    })

    it("keeps the conversation once, as the messages the panel shows, each with how it stands", async () => {
      useModel([callsReadPage(), says("It is the goliath frog.")])
      const { record } = await run(submit("Which frog is the largest?", "u1"))

      expect(Object.keys(record).sort()).toEqual([
        "createdAt",
        "id",
        "messages",
        "title",
        "updatedAt",
      ])
      expect(record.title).toBe("Which frog is the largest?")
      const [question, answer] = record.messages
      expect(question).toMatchObject({ id: "u1", role: "user", metadata: { tabId: 7 } })
      expect(answer!.metadata).toEqual({
        turn: { status: "done" },
        model: "Test model",
        fingerprint: expect.any(String) as string,
      })
      expect(partTypes(answer!)).toEqual([
        "step-start",
        "reasoning",
        "dynamic-tool",
        "step-start",
        "text",
      ])
      // What the provider attached to its thinking stays with it, to go back with it.
      expect(answer!.parts[1]).toMatchObject({ providerMetadata: SIGNATURE })
    })

    it("keeps the highlights a message went with as Chat reads them, and gives them to the model", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(new Date(2026, 11, 15, 9, 30))
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const scripted = useModel([says("Both are saved.")])
      const { record } = await run({
        type: "send",
        chatId: "chat-1",
        tabId: 7,
        trigger: "submit-message",
        message: {
          id: "u1",
          role: "user",
          parts: [
            { type: "text", text: "Save the words I highlighted" },
            {
              type: "data-highlights",
              // As a panel of another version might send them.
              data: {
                items: [
                  { id: "h1", text: "croak", shown: " ", sentence: "Males croak at dusk." },
                  { text: "", sentence: "Nothing was marked here." },
                  { text: "chorus", shown: "song", sentence: "A chorus fills the pond." },
                ],
                omitted: 2.5,
              } as never,
            },
          ],
        },
      })

      expect(record.messages[0]!.parts).toEqual([
        { type: "text", text: "Save the words I highlighted" },
        {
          type: "data-highlights",
          data: {
            items: [
              { text: "croak", sentence: "Males croak at dusk." },
              { text: "chorus", shown: "song", sentence: "A chorus fills the pond." },
            ],
            omitted: 2,
          },
        },
      ])
      const question = scripted.prompts[0]!.at(-1)!
      expect(question).toMatchObject({
        role: "user",
        content: [
          { type: "text", text: "Save the words I highlighted" },
          {
            type: "text",
            text: [
              "<date>2026-12-15</date>",
              "<highlights>",
              '<highlight text="croak">Males croak at dusk.</highlight>',
              '<highlight text="chorus" shown="song">A chorus fills the pond.</highlight>',
              "[2 more not included: the message had no room for them]",
              "</highlights>",
            ].join("\n"),
          },
        ],
      })
    })

    it("keeps the AI action a message is about and the paragraph of its selection, and tells the model the action", async () => {
      const scripted = useModel([says("Here is a shorter one.")])
      const { record } = await run({
        type: "send",
        chatId: "chat-1",
        tabId: null,
        trigger: "submit-message",
        message: {
          id: "u1",
          role: "user",
          parts: [
            {
              type: "data-action",
              data: { kind: "change", actionId: "explain", name: "Explain", icon: "tabler:star" },
            },
            { type: "text", text: "Make it shorter" },
            { type: "data-selection", data: { text: "frog", paragraph: "A frog sat on a log." } },
          ],
        },
      })

      expect(record.messages[0]!.parts).toEqual([
        {
          type: "data-action",
          data: { kind: "change", actionId: "explain", name: "Explain", icon: "tabler:star" },
        },
        { type: "text", text: "Make it shorter" },
        { type: "data-selection", data: { text: "frog", paragraph: "A frog sat on a log." } },
      ])
      expect(scripted.prompts[0]!.at(-1)).toMatchObject({
        content: [
          { type: "text", text: 'I want my "Explain" action changed:\nMake it shorter' },
          { type: "text", text: expect.not.stringContaining("sat on a log") },
        ],
      })
    })

    it("sends each step what the AI SDK's own loop sends it", async () => {
      const script = (): Step[] => [
        callsReadPage("call_1"),
        callsReadPage(["call_2", "call_3"]),
        says("It is the goliath frog."),
      ]
      const ours = useModel(script())
      await run(submit("Which frog is the largest?"))

      const theirs = scriptModel(script())
      const tools = toToolSet(createPageTools({ tabId: 7, expected: null }), (output) => output)
      const result = streamText({
        model: theirs.model,
        instructions: SYSTEM,
        // The question as it was kept: with the date it was sent on.
        messages: [toUserModelMessage(stored().messages[0]!)],
        tools,
        stopWhen: isStepCount(5),
      })
      await result.consumeStream()

      expect(ours.prompts).toHaveLength(3)
      expect(ours.prompts).toEqual(theirs.prompts)
    })

    it("keeps the user's date with the question, and gives it to the model with the question", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(new Date(2026, 11, 15, 9, 30))
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const { prompts } = useModel([says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))

      expect(stored().messages[0]!.metadata).toEqual({ tabId: 7, date: "2026-12-15" })
      expect(JSON.stringify(prompts[0]!.at(-1))).toContain("<date>2026-12-15</date>")
    })

    it("sends the next turn the last one's conversation with only more at its end", async () => {
      const first = useModel([callsReadPage(), says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))
      const second = useModel([says("In Cameroon.")])
      await run(submit("Where does it live?"))

      const before = first.prompts.at(-1)!
      const after = second.prompts[0]!
      expect(after.slice(0, before.length)).toEqual(before)
      expect(after.slice(before.length).map((message) => message.role)).toEqual([
        "assistant",
        "user",
      ])
      expect(hasReasoning(after)).toBe(true)
    })

    it("leaves what a provider attached to its answers out for another model", async () => {
      useModel([callsReadPage(), says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))
      const { prompts } = useModel([says("In Cameroon.")], { key: "another-model" })
      await run(submit("Where does it live?"))

      expect(hasReasoning(prompts[0])).toBe(false)
      expect(JSON.stringify(prompts[0])).not.toContain("sig-1")
      // The conversation keeps it: the first model takes it back.
      expect(JSON.stringify(stored().messages)).toContain("sig-1")
    })

    it("runs a tool call whose input ends with a closing bracket too many", async () => {
      const calls = (input: string): StreamPart[] => [
        { type: "stream-start", warnings: [] },
        { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input },
        finish("tool-calls"),
      ]
      useModel([calls('{"part":{"index":2}}}'), says("Read.")])
      await run(submit("Read part 2"))

      expect(state.readPage).toHaveBeenCalledWith({ part: { index: 2 } })
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("answers a call to a tool the model made up, and sends it on under a name providers take", async () => {
      const madeUp: StreamPart[] = [
        { type: "stream-start", warnings: [] },
        {
          type: "tool-call",
          toolCallId: "call_1",
          toolName: "multi_tool_use.parallel",
          input: "{}",
        },
        finish("tool-calls"),
      ]
      const { prompts } = useModel([madeUp, says("Sorry.")])
      await run(submit("Read it"))

      expect(lastAnswer().parts[1]).toMatchObject({
        toolName: "multi_tool_use.parallel",
        state: "output-error",
      })
      const names = prompts[1]!.flatMap((message) =>
        message.role === "assistant" || message.role === "tool"
          ? message.content.flatMap((part) => ("toolName" in part ? [part.toolName] : []))
          : [],
      )
      expect(names).toEqual(["multi_tool_use_parallel", "multi_tool_use_parallel"])
    })

    // OpenAI's chat completions, behind most of the user's own gateways,
    // refuse a request that carries such a name, and so every later one.
    it("goes on with such a turn on an OpenAI-compatible provider, which is sent the name it takes", async () => {
      const requests: { messages: { role: string; tool_calls?: unknown[] }[] }[] = []
      const chunk = (delta: object, finishReason: string | null) =>
        `data: ${JSON.stringify({
          id: "chatcmpl-1",
          object: "chat.completion.chunk",
          created: 1,
          model: "test-model",
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        })}\n\n`
      const call = {
        index: 0,
        id: "call_1",
        type: "function",
        function: { name: "multi_tool_use.parallel", arguments: "{}" },
      }
      const answers = [
        chunk({ role: "assistant", tool_calls: [call] }, null) + chunk({}, "tool_calls"),
        chunk({ role: "assistant", content: "The goliath frog." }, null) + chunk({}, "stop"),
      ]
      // A custom Chat Completions provider, made as the extension makes it. The
      // AI SDK reads the global fetch when it sends a request.
      vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        requests.push(JSON.parse(init!.body as string))
        return new Response(`${answers[requests.length - 1]}data: [DONE]\n\n`, {
          headers: { "content-type": "text/event-stream" },
        })
      })
      onTestFinished(() => {
        vi.unstubAllGlobals()
      })
      const config: LLMProviderConfig = {
        ...DEFAULT_PROVIDER_CONFIG["openai-compatible"],
        baseURL: "https://gateway.test/v1",
        apiKey: "test-key",
        model: { model: "use-custom-model", isCustomModel: true, customModel: "test-model" },
      }
      useModel([])
      ;(state.chatModel as ChatModel).model = getLanguageModelForConfig(config, {
        websiteUrl: "https://example.com",
      })
      await run(submit("Which frog is the largest?"))

      expect(requests).toHaveLength(2)
      expect(requests[1]!.messages.find(({ role }) => role === "assistant")!.tool_calls).toEqual([
        {
          id: "call_1",
          type: "function",
          function: { name: "multi_tool_use_parallel", arguments: "{}" },
        },
      ])
      // The conversation that is kept names the call as the model made it. A
      // provider that streams a call's input has the AI SDK keep it by its name.
      expect(lastAnswer().parts[1]).toMatchObject({
        type: "tool-multi_tool_use.parallel",
        state: "output-error",
      })
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("reports the turn once, with what it took", async () => {
      useModel([callsReadPage(), says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))

      await vi.waitFor(() => expect(mocks.captureFeatureUsed).toHaveBeenCalledTimes(1))
      expect(mocks.captureFeatureUsed.mock.calls[0]![0]).toMatchObject({
        feature: "chat",
        outcome: "success",
        step_count: 2,
        tool_call_count: 1,
      })
      expect(mocks.recordActiveDay).toHaveBeenCalledTimes(1)
    })

    it("keeps how its model counts tokens with the answer, for the turns that follow", async () => {
      useModel([says("It is the goliath frog.", "stop", { input: BASE_TOKENS * 2, output: 20 })])
      await run(submit("Which frog is the largest?"))

      const scale = lastAnswer().metadata?.tokenScale
      expect(scale?.model).toBe("test-model")
      expect(scale?.scale).toBeGreaterThan(1.5)
      expect(scale?.scale).toBeLessThan(2.5)
    })
  })

  describe("a step that does not end whole", () => {
    it("keeps the text of a step cut off on the output limit, and says the turn failed", async () => {
      useModel([says("Frogs are", "length")])
      const { chunks } = await run(submit("Tell me about frogs"))

      const answer = lastAnswer()
      expect(answer.metadata?.turn).toMatchObject({ status: "failed", kind: "cut_off" })
      expect(answer.parts).toEqual([
        { type: "step-start" },
        { type: "text", text: "Frogs are", state: "done" },
      ])
      expect(chunks.at(-1)).toMatchObject({
        type: "finish",
        messageMetadata: { turn: { status: "failed", kind: "cut_off" } },
      })
    })

    it("writes a cut-off step anew when asked to try again, in place of going on after it", async () => {
      useModel([says("Frogs are", "length")])
      await run(submit("Tell me about frogs"))
      const { prompts } = useModel([says("Frogs are amphibians.")])
      const { record } = await run(goOn)

      expect(prompts[0]!.map((message) => message.role)).toEqual(["system", "user"])
      expect(record.messages.map((message) => message.role)).toEqual(["user", "assistant"])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("does not run the calls of a step that was cut off, and keeps none of them", async () => {
      const cutOff: StreamPart[] = [
        { type: "stream-start", warnings: [] },
        { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: "{}" },
        finish("length"),
      ]
      useModel([cutOff])
      await run(submit("Read it"))

      expect(state.readPage).not.toHaveBeenCalled()
      expect(lastAnswer().parts).toEqual([])
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "cut_off" })
    })

    // A step's output limit counts its thinking and the input of the calls it writes: a
    // step after one that saved notes can end on the limit before it has shown a word.
    it.each([
      [
        "while it thought",
        [
          { type: "stream-start", warnings: [] },
          { type: "reasoning-start", id: "r1" },
          { type: "reasoning-delta", id: "r1", delta: "Now I should" },
          { type: "reasoning-end", id: "r1" },
          finish("length"),
        ],
      ],
      [
        "while it wrote a call",
        [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: "call_2", toolName: "read_page", input: "{}" },
          finish("length"),
        ],
      ],
    ] as [string, StreamPart[]][])(
      "keeps the steps before one cut off %s, and tries again without running their tools again",
      async (_name, cutOff) => {
        useModel([callsReadPage("call_1"), cutOff])
        await run(submit("Read it and tell me"))
        expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "cut_off" })
        expect(partTypes(lastAnswer())).toEqual(["step-start", "reasoning", "dynamic-tool"])

        const { prompts } = useModel([says("It is about frogs.")])
        const { record } = await run(goOn)

        expect(prompts[0]!.map((message) => message.role)).toEqual([
          "system",
          "user",
          "assistant",
          "tool",
        ])
        expect(state.readPage).toHaveBeenCalledTimes(1)
        expect(record.messages.map((message) => message.role)).toEqual([
          "user",
          "assistant",
          "assistant",
        ])
        expect(partTypes(record.messages[1]!)).toEqual(["step-start", "reasoning", "dynamic-tool"])
        expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
      },
    )

    it.each([
      ["the model's call fails", new Error("No network")],
      ["the provider ends the step on an error", says("Frogs are", "error")],
      ["the stream ends before the provider said it was done", says("Frogs are", "interrupted")],
    ] as [string, Step][])("keeps nothing of a step when %s", async (_name, step) => {
      useModel([step])
      const { chunks } = await run(submit("Tell me about frogs"))

      const answer = lastAnswer()
      expect(answer.parts).toEqual([])
      expect(answer.metadata?.turn).toMatchObject({ status: "failed", kind: "error" })
      expect(chunks.at(-1)).toMatchObject({ type: "finish" })
      await vi.waitFor(() => expect(mocks.captureFeatureUsed).toHaveBeenCalledTimes(1))
      expect(mocks.captureFeatureUsed.mock.calls[0]![0]).toMatchObject({ outcome: "failure" })
    })

    it("says what the user can do about a failure the server names a way past", async () => {
      useModel([
        new BackgroundStreamError("HOSTED_AI_TIER_RESTRICTED", "Upgrade to use this model"),
      ])
      await run(submit("Tell me about frogs"))

      const turn = lastAnswer().metadata?.turn
      expect(turn).toMatchObject({ status: "failed", kind: "error" })
      expect(turn?.status === "failed" && turn.error.action).toBeTruthy()
    })

    it("goes on from the steps that were kept when asked to try again, running no tool twice", async () => {
      useModel([callsReadPage(), new Error("No network")])
      await run(submit("Which frog is the largest?"))
      expect(partTypes(lastAnswer())).toEqual(["step-start", "reasoning", "dynamic-tool"])

      const { prompts } = useModel([says("It is the goliath frog.")])
      const { record } = await run(goOn)

      expect(state.readPage).toHaveBeenCalledTimes(1)
      expect(prompts[0]!.map((message) => message.role)).toEqual([
        "system",
        "user",
        "assistant",
        "tool",
      ])
      // The answer that failed stays as it was, and the new one follows it.
      expect(record.messages.map((message) => message.metadata?.turn?.status)).toEqual([
        undefined,
        "failed",
        "done",
      ])
    })

    it("keeps a step whose tools ran although its provider sent an error, and fails the turn after it", async () => {
      const withError: StreamPart[] = [
        { type: "stream-start", warnings: [] },
        { type: "error", error: new Error("A warning from the provider") },
        { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: "{}" },
        finish("tool-calls"),
      ]
      useModel([withError, says("It is about frogs.")])
      await run(submit("Read it"))

      expect(state.readPage).toHaveBeenCalledTimes(1)
      expect(lastAnswer().parts.at(-1)).toMatchObject({ state: "output-available" })
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "error" })

      // Trying again reads what the tool did, and does not run it a second time.
      await run(goOn)
      expect(state.readPage).toHaveBeenCalledTimes(1)
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    // Kept with the turn failed, the answer would end what the next try is
    // sent, and Claude refuses a conversation that ends on its own words
    // while it thinks.
    it("keeps nothing of an answer whose provider sent an error, and writes it anew when asked to try again", async () => {
      const withError: StreamPart[] = [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "It is about" },
        { type: "text-end", id: "t1" },
        { type: "error", error: new Error("Overloaded") },
        finish("stop"),
      ]
      const { prompts } = useModel([withError, says("It is about frogs.")])
      await run(submit("What is it about?"))

      expect(lastAnswer().parts.filter((part) => part.type === "text")).toEqual([])
      expect(lastAnswer().metadata?.turn).toMatchObject({
        status: "failed",
        kind: "error",
        error: { message: "Overloaded" },
      })

      await run(goOn)
      expect(prompts[1]!.at(-1)).toMatchObject({ role: "user" })
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("has nothing to go on with once a turn has ended", async () => {
      useModel([says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))
      const before = structuredClone(stored())

      const { prompts } = useModel([])
      const { chunks, record } = await run(goOn)

      expect(chunks).toEqual([])
      expect(prompts).toEqual([])
      expect(record).toEqual(before)
    })

    it("fails before the model is asked when no model can be had, and says so on the answer", async () => {
      state.chatModel = new Error("Choose a model for Chat first.")
      const { chunks } = await run(submit("Hi"))

      expect(lastAnswer().metadata?.turn).toEqual({
        status: "failed",
        kind: "error",
        error: expect.objectContaining({ message: "Choose a model for Chat first." }) as object,
      })
      expect(chunks.map((chunk) => chunk.type)).toEqual(["start", "finish"])
    })

    it("ends a turn that takes every step one may, and goes on when asked to", async () => {
      const steps = Array.from({ length: 31 }, (_, index) => callsReadPage(`call_${index}`))
      const first = useModel(steps)
      await run(submit("Read all of it"))

      expect(first.prompts).toHaveLength(30)
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "steps" })

      const second = useModel([says("That was all.")])
      await run(goOn)
      expect(second.prompts).toHaveLength(1)
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })
  })

  describe("a turn the user stops", () => {
    it("keeps the text that was shown, and tells the model where the answer was stopped", async () => {
      useModel([
        hangsAfter([
          { type: "stream-start", warnings: [] },
          { type: "reasoning-start", id: "r1" },
          { type: "reasoning-delta", id: "r1", delta: "Let me think." },
          { type: "reasoning-end", id: "r1", providerMetadata: SIGNATURE },
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: "Frogs are" },
        ]),
      ])
      const stop = new AbortController()
      const { chunks, done } = start(submit("Tell me about frogs"), stop.signal)
      await vi.waitFor(() => expect(chunks.some((chunk) => chunk.type === "text-delta")).toBe(true))
      stop.abort()
      await done

      const answer = lastAnswer()
      expect(answer.metadata?.turn).toEqual({ status: "stopped" })
      // No thinking: a block cut short has no signature.
      expect(answer.parts).toEqual([
        { type: "step-start" },
        { type: "text", text: "Frogs are", state: "done" },
      ])
      expect(chunks.slice(-2)).toEqual([
        { type: "message-metadata", messageMetadata: { turn: { status: "stopped" } } },
        { type: "abort" },
      ])
      expect(chunks.filter((chunk) => chunk.type === "abort")).toHaveLength(1)

      const { prompts } = useModel([says("Amphibians.")])
      await run(submit("Go on"))
      expect(JSON.stringify(prompts[0])).toContain("(The user stopped this answer here.)")
    })

    it("keeps a step whose tools were running, and marks the call that was cut short", async () => {
      const stop = new AbortController()
      state.readPage = vi.fn<ReadPage>(
        async () =>
          await new Promise((_resolve, reject) => {
            stop.signal.addEventListener("abort", () => reject(new Error("The request was cut")))
          }),
      )
      useModel([callsReadPage()])
      const { done } = start(submit("Read it"), stop.signal)
      await vi.waitFor(() => expect(state.readPage).toHaveBeenCalled())
      stop.abort()
      await done

      const answer = lastAnswer()
      expect(answer.metadata?.turn).toEqual({ status: "stopped" })
      expect(partTypes(answer)).toEqual(["step-start", "reasoning", "dynamic-tool"])
      expect(answer.parts.at(-1)).toMatchObject({
        state: "output-error",
        errorText: STOPPED_CALL_NOTE,
      })
    })

    it("stops before the model is asked when it is stopped while the tools are listed", async () => {
      const stop = new AbortController()
      state.listTools = async (signal) =>
        await new Promise((resolve) => signal.addEventListener("abort", () => resolve(null)))
      const { prompts } = useModel([])
      const { done } = start(submit("Hi"), stop.signal)
      await vi.waitFor(() => expect(stored()).toBeDefined())
      stop.abort()
      await done

      expect(prompts).toEqual([])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "stopped" })
    })
  })

  describe("a turn the browser cut short", () => {
    const interrupted = (parts: Part[]) => {
      const record = createConversationRecord("chat-1")
      record.messages.push(
        { ...userMessage("u1", "Save the word"), metadata: { tabId: 7 } },
        { id: "a1", role: "assistant", metadata: { turn: { status: "running" } }, parts },
      )
      state.records.set("chat-1", record)
    }
    const openStep: Part[] = [
      { type: "step-start" },
      {
        type: "dynamic-tool",
        toolCallId: "call_1",
        toolName: "read_page",
        state: "output-available",
        input: {},
        output: { text: "Frogs." },
      },
      {
        type: "dynamic-tool",
        toolCallId: "call_2",
        toolName: "read_page",
        state: "input-available",
        input: {},
      },
    ]

    it("is read back as failed, each call that was not seen to finish saying so", async () => {
      interrupted(openStep)
      const record = await readSettledConversation("chat-1")

      const answer = record!.messages.at(-1)!
      expect(answer.metadata?.turn).toMatchObject({ status: "failed", kind: "interrupted" })
      expect(answer.parts[1]).toMatchObject({ state: "output-available" })
      expect(answer.parts[2]).toMatchObject({
        state: "output-error",
        errorText: INTERRUPTED_CALL_NOTE,
      })
      expect(stored()).toEqual(record)
    })

    it("goes on from what its tools had done when asked to try again", async () => {
      interrupted(openStep)
      const { prompts } = useModel([says("Saved.")])
      await run(goOn)

      expect(state.readPage).not.toHaveBeenCalled()
      expect(toolResultsIn(prompts[0]!)).toEqual(["Frogs.", INTERRUPTED_CALL_NOTE])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("keeps each call's answer as it comes, before the step has ended", async () => {
      let release!: (text: string) => void
      state.readPage = vi
        .fn<ReadPage>()
        .mockResolvedValueOnce("The first part.")
        .mockImplementationOnce(async () => await new Promise((resolve) => (release = resolve)))
      useModel([callsReadPage(["call_1", "call_2"]), says("Done.")])
      const { done } = start(submit("Read two parts"))

      await vi.waitFor(() => {
        const calls = lastAnswer().parts.filter((part) => part.type === "dynamic-tool")
        expect(calls.map((part) => part.state)).toEqual(["output-available", "input-available"])
      })
      // The model's part of the step is kept with it, whole.
      expect(lastAnswer().parts[1]).toMatchObject({
        type: "reasoning",
        providerMetadata: SIGNATURE,
      })
      expect(lastAnswer().metadata?.turn).toEqual({ status: "running" })

      release("The second part.")
      await done
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })
  })

  describe("answering again", () => {
    it("drops every answer the question has and reads the tab it was asked on", async () => {
      useModel([callsReadPage(), new Error("No network")])
      await run(submit("Which frog is the largest?", "u1"))
      useModel([says("It is the goliath frog.")])
      await run(goOn)
      expect(stored().messages).toHaveLength(3)

      vi.mocked(createPageTools).mockClear()
      const { prompts } = useModel([says("The goliath frog.")])
      const { record } = await run(answerAgain)

      expect(record.messages.map((message) => message.role)).toEqual(["user", "assistant"])
      expect(prompts[0]!.map((message) => message.role)).toEqual(["system", "user"])
      // The panel may be beside another tab by now: the page has to be the question's still.
      expect(createPageTools).toHaveBeenCalledWith(
        { tabId: 7, expected: { title: "Frogs", url: "https://example.com/frogs" } },
        expect.anything(),
      )
    })

    it("has nothing to answer in a conversation with no question", async () => {
      const { prompts } = useModel([])
      const { chunks } = await run(answerAgain)
      expect(chunks).toEqual([])
      expect(prompts).toEqual([])
    })
  })

  describe("a conversation that has grown long", () => {
    it("leaves out what the provider attached when that alone makes room, and asks for no summary", async () => {
      const limits = { tokens: 1_000_000, optionChars: 1_000 }
      const signature = { anthropic: { signature: "s".repeat(800) } }
      useModel([callsReadPage("call_1", signature), says("It is the goliath frog.")], { limits })
      await run(submit("Which frog is the largest?"))

      const { prompts } = useModel([says("In Cameroon.")], { limits })
      const { chunks } = await run(submit("Where does it live?"))

      expect(prompts).toHaveLength(1)
      expect(hasReasoning(prompts[0])).toBe(false)
      // Nothing the user saw was cut.
      expect(toolResultsIn(prompts[0]!)).toEqual(["The goliath frog is the largest frog."])
      expect(recordsOf(lastAnswer())).toEqual([{ state: "done", kind: "state" }])
      expect(chunks).toContainEqual({
        type: "data-compaction",
        id: "compaction-0",
        data: { state: "done", kind: "state" },
      })
    })

    it("leaves the earlier large tool results out when that makes room, and asks for no summary", async () => {
      const limits = limitFor(0.75, 3_000)
      state.readPage = vi.fn<ReadPage>(async () => page(3_000))
      useModel([callsReadPage(), says("It is the goliath frog.")], { limits })
      await run(submit("Which frog is the largest?"))

      const { prompts } = useModel([says("In Cameroon.")], { limits })
      await run(submit("Where does it live?"))

      expect(prompts).toHaveLength(1)
      expect(toolResultsIn(prompts[0]!)[0]).toBe(LEFT_OUT)
      expect(recordsOf(lastAnswer())).toEqual([{ state: "done", kind: "trimmed" }])
      // The conversation itself keeps every result whole.
      expect(JSON.stringify(stored().messages[1])).toContain(page(3_000))
    })

    it("has the model write a summary when cutting does not make room, and goes on from it", async () => {
      seed(6, 1_000)
      const { prompts } = useModel([says("The user asked six questions."), says("Answer seven.")], {
        limits: limitFor(0.8, 6_000),
      })
      const { chunks } = await run(submit("question 7", "u7"))

      // The summary is asked for at the end of the conversation as it stands.
      expect(lastTextOf(prompts[0]!)).toBe(SUMMARY_INSTRUCTION)
      expect(prompts[0]!.filter((message) => message.role === "user")).toHaveLength(8)

      expect(recordsOf(lastAnswer())).toEqual([
        {
          state: "done",
          kind: "summary",
          summary: "The user asked six questions.",
          keptFrom: "u5",
        },
      ])
      expect(chunks.filter((chunk) => chunk.type === "data-compaction")).toEqual([
        { type: "data-compaction", id: "compaction-0", data: { state: "running" } },
        expect.objectContaining({
          id: "compaction-0",
          data: expect.objectContaining({ kind: "summary" }) as object,
        }),
      ])

      const answered = prompts[1]!
      expect(JSON.stringify(answered[1])).toContain("The user asked six questions.")
      expect(JSON.stringify(answered)).not.toContain("question 4")
      expect(JSON.stringify(answered)).toContain("question 5")
      expect(lastTextOf(answered)).toContain("question 7")
      // The panel still has every message.
      expect(stored().messages).toHaveLength(14)
    })

    it("gives the next turn the summary too, and the turns since", async () => {
      seed(6, 1_000)
      const limits = limitFor(0.8, 6_000)
      useModel([says("The user asked six questions."), says("Answer seven.")], { limits })
      await run(submit("question 7", "u7"))
      const { prompts } = useModel([says("Answer eight.")], { limits })
      await run(submit("question 8", "u8"))

      expect(prompts).toHaveLength(1)
      expect(JSON.stringify(prompts[0]![1])).toContain("The user asked six questions.")
      expect(JSON.stringify(prompts[0])).toContain("Answer seven.")
      expect(JSON.stringify(prompts[0])).not.toContain("question 4")
    })

    it.each([
      ["the model's call fails", new Error("No network")],
      ["the model calls a tool in place of writing it", callsReadPage()],
      ["a filter cuts it short", says("The user", "content-filter")],
      ["it breaks off", says("The user", "interrupted")],
    ] as [string, Step][])("goes on without a summary when %s", async (_name, step) => {
      seed(6, 1_000)
      const { prompts } = useModel([step, says("Answer seven.")], { limits: limitFor(0.8, 6_000) })
      await run(submit("question 7", "u7"))

      expect(state.readPage).not.toHaveBeenCalled()
      // A record that says nothing: the model is given the conversation whole.
      expect(recordsOf(lastAnswer())).toEqual([{ state: "done" }])
      expect(JSON.stringify(prompts[1])).toContain("question 1")
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    // A summary stands for what came before the question being answered, and for no more
    // of a turn that keeps what it read. Try again after a first turn that read five parts
    // of a page and failed had one written: a model call paid for, nothing replaced, and
    // the summary in front of every step after.
    it("asks for no summary when nothing came before the question being answered", async () => {
      const limits = limitFor(0.75, 3_000)
      state.readPage = vi.fn<ReadPage>(async () => page(3_000))
      useModel([callsReadPage("call_1"), new Error("No network")], { limits })
      await run(submit("Read it and tell me"))
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "error" })

      const { prompts } = useModel([says("It is about frogs.")], { limits })
      await run(goOn)

      expect(prompts).toHaveLength(1)
      expect(toolResultsIn(prompts[0]!)).toEqual([page(3_000)])
      expect(recordsOf(lastAnswer())).toEqual([])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("asks for no summary when too little came before the question for one to give room back", async () => {
      seed(1, 100)
      const limits = limitFor(0.75, 3_100)
      state.readPage = vi.fn<ReadPage>(async () => page(3_000))
      useModel([callsReadPage("call_1"), new Error("No network")], { limits })
      await run(submit("question 2", "u2"))

      const { prompts } = useModel([says("It is about frogs.")], { limits })
      await run(goOn)

      expect(prompts).toHaveLength(1)
      expect(JSON.stringify(prompts[0])).toContain("question 1")
      expect(recordsOf(lastAnswer())).toEqual([])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("has a summary written on Try again when much came before the question", async () => {
      seed(4, 1_000)
      const limits = limitFor(0.8, 5_000)
      state.readPage = vi.fn<ReadPage>(async () => page(1_000))
      useModel([callsReadPage("call_1"), new Error("No network")], { limits })
      await run(submit("question 5", "u5"))

      const { prompts } = useModel([says("The user asked four questions."), says("Answer five.")], {
        limits,
      })
      await run(goOn)

      expect(lastTextOf(prompts[0]!)).toBe(SUMMARY_INSTRUCTION)
      expect(recordsOf(lastAnswer())).toEqual([
        {
          state: "done",
          kind: "summary",
          summary: "The user asked four questions.",
          keptFrom: "u4",
        },
      ])
      expect(JSON.stringify(prompts[1])).not.toContain("question 3")
      // The turn being answered keeps what it read.
      expect(toolResultsIn(prompts[1]!)).toEqual([page(1_000)])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("does not keep a summary that leaves the conversation no smaller", async () => {
      seed(2, 800)
      const { prompts } = useModel([says(page(2_000)), says("Answer three.")], {
        limits: limitFor(0.75, 1_600),
      })
      await run(submit("question 3", "u3"))

      expect(lastTextOf(prompts[0]!)).toBe(SUMMARY_INSTRUCTION)
      expect(recordsOf(lastAnswer())).toEqual([{ state: "done" }])
      expect(JSON.stringify(prompts[1])).toContain("question 1")
      expect(JSON.stringify(prompts[1])).not.toContain(page(2_000))
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    // A summary's record leaves the earlier large results out as well, so their room is
    // not a summary's to give. Try again on a turn that had read three parts of a page,
    // two more read in the turn before it, had a summary written for the room of those
    // two: it left the conversation larger than leaving them out would have, and stood
    // in for the first exchange.
    it("asks for no summary where one would give no more room than leaving earlier results out", async () => {
      const limits = limitFor(0.8, 9_600)
      state.readPage = vi.fn<ReadPage>(async () => page(3_400))
      useModel([callsReadPage("call_1"), says("It is about frogs.")], { limits })
      await run(submit("question 1", "u1"))
      state.readPage = vi.fn<ReadPage>(async () => page(6_200))
      useModel([callsReadPage("call_2"), new Error("No network")], { limits })
      await run(submit("question 2", "u2"))
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "error" })

      const { prompts } = useModel([says("They eat insects.")], { limits })
      await run(goOn)

      expect(prompts).toHaveLength(1)
      expect(toolResultsIn(prompts[0]!)).toEqual([page(3_400), page(6_200)])
      expect(recordsOf(lastAnswer())).toEqual([])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("does not keep a summary that takes more room than the messages it stands for", async () => {
      const limits = limitFor(0.8, 4_500)
      state.readPage = vi.fn<ReadPage>(async () => page(1_500))
      useModel([callsReadPage("call_1"), says("answer 1 ".padEnd(3_000 * 3, "x"))], { limits })
      await run(submit("question 1", "u1"))

      // Longer than the first exchange, shorter than that with what it read.
      const { prompts } = useModel([says(page(3_600)), says("Answer two.")], { limits })
      await run(submit("question 2", "u2"))

      expect(lastTextOf(prompts[0]!)).toBe(SUMMARY_INSTRUCTION)
      expect(recordsOf(lastAnswer())).toEqual([{ state: "done" }])
      expect(JSON.stringify(prompts[1])).toContain("question 1")
      expect(toolResultsIn(prompts[1]!)).toEqual([page(1_500)])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("gives the conversation whole again to an answer written without the summary", async () => {
      seed(6, 1_000)
      useModel([says("The user asked six questions."), says("Answer seven.")], {
        limits: limitFor(0.8, 6_000),
      })
      await run(submit("question 7", "u7"))

      const { prompts } = useModel([says("Answer seven, again.")])
      await run(answerAgain)
      expect(JSON.stringify(prompts[0])).toContain("question 1")
      expect(recordsOf(lastAnswer())).toEqual([])
    })

    // The model has said nothing from them yet: Claude Haiku 5.5, finding a
    // part it had read gone in the middle of a turn, read the page again.
    it("keeps what a turn has read until it has answered, and tells the model when the answer holds no more", async () => {
      const limits = { tokens: Math.round((BASE_TOKENS + 2_150) / 0.92) }
      state.readPage = vi.fn<ReadPage>(async () => page(1_000))
      const { prompts } = useModel(
        [callsReadPage("call_1"), callsReadPage("call_2"), callsReadPage("call_3"), says("Read.")],
        { limits },
      )
      await run(submit("Read all of it"))

      const [first, second, third] = toolResultsIn(prompts[3]!)
      expect([first, second]).toEqual([page(1_000), page(1_000)])
      expect(third).toMatch(/no room/)
      expect(third!.length).toBeLessThan(page(1_000).length / 2)
      expect(recordsOf(lastAnswer()).filter(({ kind }) => kind === "trimmed")).toEqual([])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("makes room for a turn's reading by leaving out what earlier turns read", async () => {
      const limits = { tokens: Math.round((BASE_TOKENS + 2_600) / 0.92) }
      state.readPage = vi.fn<ReadPage>(async () => page(1_000))
      useModel([callsReadPage("call_1"), says("It is about frogs.")], { limits })
      await run(submit("Read the first part"))

      const { prompts } = useModel(
        [callsReadPage("call_2"), callsReadPage("call_3"), says("And toads.")],
        { limits },
      )
      await run(submit("Read the next two"))

      // The second part fits beside the first. The third does not: the first,
      // which the model has answered from, goes for it.
      expect(toolResultsIn(prompts[1]!)).toEqual([page(1_000), page(1_000)])
      const [first, second, third] = toolResultsIn(prompts[2]!)
      expect(first).toBe(LEFT_OUT)
      expect([second, third]).toEqual([page(1_000), page(1_000)])
      expect(recordsOf(lastAnswer())).toEqual([{ state: "done", kind: "trimmed" }])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    // Claude signs each step's thinking with over a thousand characters, and Built-in AI
    // carries 64,000 of them a step: a turn of many steps fills those long before its text.
    it("leaves only what the provider attached out of a step when that alone makes room", async () => {
      const limits = { tokens: 1_000_000, optionChars: 1_000 }
      state.readPage = vi.fn<ReadPage>(async () => page(3_000))
      useModel([callsReadPage("call_1"), says("It is the goliath frog.")], { limits })
      await run(submit("Which frog is the largest?"))

      const signature = { anthropic: { signature: "s".repeat(900) } }
      const { prompts } = useModel([callsReadPage("call_2", signature), says("In Cameroon.")], {
        limits,
      })
      await run(submit("Where does it live?"))

      expect(hasReasoning(prompts[0])).toBe(true)
      expect(hasReasoning(prompts[1])).toBe(false)
      // What the earlier turn read is large, and is still given whole.
      expect(toolResultsIn(prompts[1]!)).toEqual([page(3_000), page(3_000)])
      expect(recordsOf(lastAnswer())).toEqual([{ state: "done", kind: "state" }])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    // For a record of results left out, the panel says "Context compacted".
    it("does not record results as left out of a full step that holds none from earlier turns", async () => {
      const limits = limitFor(0.94, 1_950)
      const { prompts } = useModel(
        [
          [
            { type: "stream-start", warnings: [] },
            { type: "reasoning-start", id: "r1" },
            { type: "reasoning-delta", id: "r1", delta: "I should read the page." },
            { type: "reasoning-end", id: "r1", providerMetadata: SIGNATURE },
            { type: "text-start", id: "t1" },
            { type: "text-delta", id: "t1", delta: page(1_900) },
            { type: "text-end", id: "t1" },
            { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: "{}" },
            finish("tool-calls"),
          ],
          says("That is all of it."),
        ],
        { limits },
      )
      await run(submit("Tell me about frogs, then read the page"))

      expect(hasReasoning(prompts[1])).toBe(false)
      expect(recordsOf(lastAnswer())).toEqual([{ state: "done", kind: "state" }])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("cuts a step's results to the room there is, and tells the model when there is none", async () => {
      const limits = { tokens: Math.round((BASE_TOKENS + 1_600) / 0.92) }
      state.readPage = vi.fn<ReadPage>(async () => page(1_000))
      const { prompts } = useModel(
        [callsReadPage(["call_1", "call_2", "call_3"]), says("That is all I could read.")],
        { limits },
      )
      await run(submit("Read three parts"))

      const [first, second, third] = toolResultsIn(prompts[1]!)
      expect(first).toBe(page(1_000))
      expect(second).toContain("this answer has no room for the rest")
      expect(third).toContain("There is no room left in this answer")
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    // A conversation's first step has no count before it. On a Free account's
    // first question, Claude Haiku 5.5 read ten parts of a page in one step: all
    // were taken in by the estimate, and by its own count the turn was then full.
    it("takes in a step's results by what its model counted for that same step", async () => {
      // By the estimate four parts fit, and by a count twice the estimate, one and a half.
      const limits = { tokens: Math.round((BASE_TOKENS * 2 + 3_060) / 0.92) }
      state.readPage = vi.fn<ReadPage>(async () => page(1_000))
      const { prompts } = useModel(
        [
          callsReadPage(["call_1", "call_2", "call_3", "call_4"], SIGNATURE, {
            input: BASE_TOKENS * 2,
            output: 0,
          }),
          says("That is as far as I could read."),
        ],
        { limits },
      )
      await run(submit("Read four parts"))

      const [first, second, third, fourth] = toolResultsIn(prompts[1]!)
      expect(first).toBe(page(1_000))
      expect(second).toContain("this answer has no room for the rest")
      expect(
        [third, fourth].every((result) => (result ?? "").includes("There is no room left")),
      ).toBe(true)
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    // Built-in AI holds a Free step to 96,000 characters, and GPT-6 Luna
    // counts a token per five characters of English: on a Free account its
    // characters run out before its tokens. Ten parts read in a first question
    // were taken in by the tokens alone, and the turn ended as full.
    it("takes in a step's results by the characters a step carries, too", async () => {
      const limits = { tokens: 1_000_000, chars: Math.round((SYSTEM.length + 4_600) / 0.92) }
      // 3,000 characters a part.
      state.readPage = vi.fn<ReadPage>(async () => page(1_000))
      const { prompts } = useModel(
        [callsReadPage(["call_1", "call_2", "call_3"]), says("That is as far as I could read.")],
        { limits },
      )
      await run(submit("Read three parts"))

      const [first, second, third] = toolResultsIn(prompts[1]!)
      expect(first).toBe(page(1_000))
      expect(second).toContain("this answer has no room for the rest")
      expect(third).toContain("There is no room left")
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("ends the turn on a conversation that no cut brings under what a step carries", async () => {
      seed(3, 2_000)
      const { prompts } = useModel([], { limits: { tokens: BASE_TOKENS + 3_000 } })
      // Too long for a summary to be asked for, too.
      await run(submit("question 4", "u4"))

      expect(prompts).toEqual([])
      const turn = lastAnswer().metadata?.turn
      expect(turn).toMatchObject({ status: "failed", kind: "full" })
      expect(turn?.status === "failed" && turn.error.message).toBe("sidePanel.chat.errors.tooLong")
    })
  })

  describe("a step its provider refuses for the conversation it was sent", () => {
    const TOO_LONG = new Error("This model's maximum context length is 8192 tokens.")

    it("is sent again once without the earlier large tool results when it was too long", async () => {
      state.readPage = vi.fn<ReadPage>(async () => page(3_000))
      useModel([callsReadPage(), says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))

      const { prompts } = useModel([TOO_LONG, says("In Cameroon.")])
      await run(submit("Where does it live?"))

      expect(prompts).toHaveLength(2)
      expect(toolResultsIn(prompts[0]!)).toEqual([page(3_000)])
      expect(toolResultsIn(prompts[1]!)[0]).toBe(LEFT_OUT)
      expect(recordsOf(lastAnswer())).toEqual([{ state: "done", kind: "trimmed" }])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("fails the turn as full when the step is refused as too long a second time", async () => {
      const { prompts } = useModel([TOO_LONG, TOO_LONG, says("Never asked.")])
      await run(submit("Which frog is the largest?"))

      expect(prompts).toHaveLength(2)
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "full" })
    })

    it("takes Built-in AI's own limits for a conversation that is too long", async () => {
      const { prompts } = useModel([
        new ChatContextOverflowError("Too many messages"),
        says("Hello."),
      ])
      await run(submit("Hi"))
      expect(prompts).toHaveLength(2)
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    // The turn read a plan the caller no longer has, or none it could read:
    // the server names its caller's plan's limits, and the rest of the turn
    // is held to them.
    it("holds the rest of the turn to the limits Built-in AI names when it refuses a step for the plan", async () => {
      state.readPage = vi.fn<ReadPage>(async () => page(3_000))
      useModel([callsReadPage(), says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))

      // Room for the conversation once the page read before is left out, and
      // not for that page, of some 9,000 characters, again.
      const named = new ChatStepTooLargeError({ chars: SYSTEM.length + 4_000 })
      const { prompts } = useModel([named, callsReadPage("call_2"), says("In Cameroon.")])
      await run(submit("Where does it live?"))

      expect(prompts).toHaveLength(3)
      expect(toolResultsIn(prompts[0]!)).toEqual([page(3_000)])
      expect(toolResultsIn(prompts[1]!)).toEqual([LEFT_OUT])
      const [, read] = toolResultsIn(prompts[2]!)
      expect(read).toMatch(/no room/)
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("sends nothing more when not even the cut conversation fits the limits Built-in AI named", async () => {
      const { prompts } = useModel([
        new ChatStepTooLargeError({ chars: 100 }),
        says("Never asked."),
      ])
      await run(submit("Hi"))

      expect(prompts).toHaveLength(1)
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "full" })
    })

    it("is sent again once without what the provider attached when that is what it refused", async () => {
      useModel([callsReadPage(), says("It is the goliath frog.")])
      await run(submit("Which frog is the largest?"))

      const { prompts } = useModel([
        new Error("Invalid `signature` in `thinking` block"),
        says("In Cameroon."),
      ])
      await run(submit("Where does it live?"))

      expect(hasReasoning(prompts[0])).toBe(true)
      expect(hasReasoning(prompts[1])).toBe(false)
      expect(toolResultsIn(prompts[1]!)).toEqual(["The goliath frog is the largest frog."])
      expect(recordsOf(lastAnswer())).toEqual([{ state: "done", kind: "state" }])
    })

    it("does not send a step again for a refusal that is not about the conversation", async () => {
      const { prompts } = useModel([new Error("Invalid API key"), says("Never asked.")])
      await run(submit("Hi"))
      expect(prompts).toHaveLength(1)
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "error" })
    })
  })

  describe("images", () => {
    /** The header of a WebP image this size: all a step reads of one to measure it. */
    function webp(width: number, height: number, padding = 0): Uint8Array {
      const data = new Uint8Array(30 + padding)
      const ascii = (offset: number, text: string) => {
        for (let index = 0; index < text.length; index++) {
          data[offset + index] = text.charCodeAt(index)
        }
      }
      const uint24 = (offset: number, value: number) => {
        data[offset] = value & 0xff
        data[offset + 1] = (value >> 8) & 0xff
        data[offset + 2] = (value >> 16) & 0xff
      }
      ascii(0, "RIFF")
      ascii(8, "WEBP")
      ascii(12, "VP8X")
      uint24(24, width - 1)
      uint24(27, height - 1)
      return data
    }

    function keepImage(id: string, padding = 0): ChatStepImage {
      const image = { mediaType: "image/webp", data: bytesToBase64(webp(800, 600, padding)) }
      state.images.set(id, image)
      return image
    }

    const imagePart = (id: string): Part => ({
      type: "data-image",
      data: { id, mediaType: "image/webp", width: 800, height: 600, bytes: 30 },
    })

    const submitImages = (text: string, ids: string[]): ChatSendRequest => ({
      type: "send",
      chatId: "chat-1",
      tabId: 7,
      trigger: "submit-message",
      message: {
        id: `u-${text}`,
        role: "user",
        parts: [...ids.map(imagePart), ...(text ? [{ type: "text" as const, text }] : [])],
      },
    })

    type PromptPart = Exclude<Prompt[number]["content"], string>[number]
    /** What the user's last message in a step held, part by part. */
    const questionOf = (prompt: Prompt): PromptPart[] => {
      const question = prompt.findLast((message) => message.role === "user")!
      return typeof question.content === "string" ? [] : [...question.content]
    }
    const filesIn = (prompt: Prompt) =>
      prompt.flatMap((message) =>
        message.role === "user" && typeof message.content !== "string"
          ? message.content.filter((part) => part.type === "file")
          : [],
      )
    const IMAGE_REFUSAL = new Error(
      "'file part media type image/webp' functionality not supported.",
    )

    it("sends a model that reads images the images of the message, before its text", async () => {
      const image = keepImage("img-1")
      const { prompts } = useModel([says("A goliath frog.")], { imageInput: true })
      await run(submitImages("Which frog is this?", ["img-1"]))

      const [first, second] = questionOf(prompts[0]!)
      expect(first).toMatchObject({ type: "file", mediaType: "image/webp" })
      expect(JSON.stringify(first)).toContain(image.data)
      expect(second).toMatchObject({ type: "text", text: "Which frog is this?" })
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("gives a model that reads none a line in each image's place", async () => {
      keepImage("img-1")
      const { prompts } = useModel([says("I cannot see it.")])
      await run(submitImages("Which frog is this?", ["img-1"]))

      expect(filesIn(prompts[0]!)).toEqual([])
      expect(questionOf(prompts[0]!)[0]).toEqual({
        type: "text",
        text: LEFT_OUT_IMAGE_NOTES.model,
      })
    })

    it("says so in place of an image no longer kept in this browser", async () => {
      const { prompts } = useModel([says("Attach it again.")], { imageInput: true })
      await run(submitImages("Which frog is this?", ["img-gone"]))

      expect(filesIn(prompts[0]!)).toEqual([])
      expect(questionOf(prompts[0]!)[0]).toEqual({
        type: "text",
        text: LEFT_OUT_IMAGE_NOTES.missing,
      })
    })

    it("keeps an image part only as it names a kept image, and titles a message of images alone", async () => {
      useModel([says("A frog.")], { imageInput: true })
      const request = submitImages("", ["img-1"])
      if (request.trigger !== "submit-message") throw new Error("A new message is sent")
      request.message.parts.push(
        {
          type: "data-image",
          data: { id: "", mediaType: "image/webp", width: 1, height: 1, bytes: 1 },
        },
        {
          type: "data-image",
          data: { id: "x", mediaType: "text/html", width: 1, height: 1, bytes: 1 },
        },
        {
          type: "data-image",
          data: { id: "y", mediaType: "image/png", width: 0, height: 1, bytes: 1 },
        },
      )
      await run(request)

      expect(stored().messages[0]!.parts).toEqual([imagePart("img-1")])
      expect(stored().title).toBe("sidePanel.chat.imageTitle")
    })

    it("fails a step the provider refused for its images, so that the user can go on without them", async () => {
      keepImage("img-1")
      useModel([IMAGE_REFUSAL], { imageInput: true })
      await run(submitImages("Which frog is this?", ["img-1"]))

      expect(lastAnswer().metadata?.turn).toMatchObject({
        status: "failed",
        kind: "error",
        error: { imagesRefused: true },
      })
    })

    it("does not say the images were refused for a step that sent none", async () => {
      useModel([IMAGE_REFUSAL])
      await run(submit("Which frog is the largest?"))

      const turn = lastAnswer().metadata?.turn
      expect(turn).toMatchObject({ status: "failed", kind: "error" })
      expect(turn?.status === "failed" && turn.error.imagesRefused).toBeFalsy()
    })

    it("goes on without the images when the user asks, each a line saying why", async () => {
      keepImage("img-1")
      useModel([IMAGE_REFUSAL], { imageInput: true })
      await run(submitImages("Which frog is this?", ["img-1"]))

      const { prompts } = useModel([says("I cannot see the image.")], { imageInput: true })
      await run({ ...goOn, dropImages: true })

      expect(filesIn(prompts[0]!)).toEqual([])
      expect(questionOf(prompts[0]!)[0]).toEqual({
        type: "text",
        text: LEFT_OUT_IMAGE_NOTES.dropped,
      })
      const [question, failed, answer] = stored().messages
      expect(question!.parts).toEqual([
        imagePart("img-1"),
        { type: "text", text: "Which frog is this?" },
      ])
      expect(recordsOf(failed!)).toEqual([{ state: "done", kind: "images" }])
      expect(answer!.metadata?.turn).toEqual({ status: "done" })
    })

    it("fails a step whose provider says it left the images out, and keeps nothing it wrote", async () => {
      keepImage("img-1")
      useModel(
        [
          [
            {
              type: "stream-start",
              warnings: [{ type: "unsupported", feature: "image input" }],
            },
            ...says("I see no image.").slice(1),
          ],
        ],
        { imageInput: true },
      )
      await run(submitImages("Which frog is this?", ["img-1"]))

      expect(lastAnswer().metadata?.turn).toMatchObject({
        status: "failed",
        kind: "error",
        error: { message: "sidePanel.chat.errors.imagesDropped", imagesRefused: true },
      })
      expect(lastAnswer().parts.filter((part) => part.type === "text")).toEqual([])
    })

    it("fails as full a message whose images are more than a step may carry", async () => {
      keepImage("img-1", 3_000)
      const { prompts } = useModel([says("Never asked.")], {
        imageInput: true,
        limits: { tokens: 80_000, imageBytes: 1_000 },
      })
      await run(submitImages("Which frog is this?", ["img-1"]))

      expect(prompts).toHaveLength(0)
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "full" })
    })
  })

  describe("a call that waits for the user", () => {
    const deleteNotes = vi.fn<ChatToolEntry["run"]>(async () => ({ text: "Deleted 1 note." }))
    const DELETE_NOTES: ChatToolEntry = {
      name: "delete_notes",
      description: "Delete notes.",
      effect: "change",
      inputSchema: { type: "object", properties: {}, additionalProperties: true },
      run: async (args, options) => await deleteNotes(args, options),
    }

    /** A step that calls delete_notes, and read_page with it when asked. */
    const callsDeleteNotes = (withReadPage = false): StreamPart[] => [
      { type: "stream-start", warnings: [] },
      ...(withReadPage
        ? [{ type: "tool-call", toolCallId: "call_r", toolName: "read_page", input: "{}" } as const]
        : []),
      {
        type: "tool-call",
        toolCallId: "call_d",
        toolName: "delete_notes",
        input: '{"ids":["n1"]}',
      },
      finish("tool-calls"),
    ]

    const waitingCall = () => {
      const part = lastAnswer().parts.find(
        (candidate) => "toolCallId" in candidate && candidate.toolCallId === "call_d",
      )
      if (!part || !("approval" in part) || !part.approval) throw new Error("No call waits")
      return part
    }
    const decide = (approved: boolean): ChatSendRequest => ({
      type: "send",
      chatId: "chat-1",
      trigger: "decide",
      decisions: [{ approvalId: waitingCall().approval!.id, approved }],
    })

    beforeEach(() => {
      deleteNotes.mockClear()
      state.notebookTools = [DELETE_NOTES]
    })

    it("ends the turn as waiting before a call that changes the user's notes, which does not run", async () => {
      const { prompts } = useModel([callsDeleteNotes()])
      const { chunks } = await run(submit("Delete the note on frogs"))

      expect(prompts).toHaveLength(1)
      expect(deleteNotes).not.toHaveBeenCalled()
      expect(lastAnswer().metadata?.turn).toEqual({ status: "waiting" })
      expect(waitingCall()).toMatchObject({
        state: "approval-requested",
        approval: { descriptor: { args: [{ name: "delete_notes", value: '{"ids":["n1"]}' }] } },
      })
      // The card is drawn from what the background read, sent with the request.
      expect(chunks).toContainEqual(
        expect.objectContaining({
          type: "tool-approval-request",
          toolCallId: "call_d",
          approvalDescriptor: { args: [{ name: "delete_notes", value: '{"ids":["n1"]}' }] },
        }),
      )
      expect(chunks.at(-1)).toEqual({
        type: "finish",
        messageMetadata: { turn: { status: "waiting" } },
      })
    })

    it("runs a call the user allowed, in the answer that waited, and goes on", async () => {
      useModel([callsDeleteNotes()])
      await run(submit("Delete the note on frogs"))
      const waitingId = lastAnswer().id

      const { prompts } = useModel([says("Deleted it.")])
      const { chunks, record } = await run(decide(true))

      expect(deleteNotes).toHaveBeenCalledTimes(1)
      expect(deleteNotes).toHaveBeenCalledWith({ ids: ["n1"] }, expect.anything())
      expect(record.messages).toHaveLength(2)
      expect(lastAnswer().id).toBe(waitingId)
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
      expect(waitingCall()).toMatchObject({
        state: "output-available",
        output: { text: "Deleted 1 note." },
      })
      expect(toolResultsIn(prompts[0]!)).toEqual(["Deleted 1 note."])
      // The model is sent the call and its result, and nothing of the user's decision.
      expect(JSON.stringify(prompts[0])).not.toContain("approval")
      // The panel writes the answer anew from its start, so it is sent the answer as it stood.
      expect(chunks[0]).toMatchObject({ type: "start", messageId: waitingId })
      const types = chunks.map((chunk) => chunk.type)
      expect(types.indexOf("tool-approval-response")).toBeLessThan(
        types.indexOf("tool-output-available"),
      )
    })

    it("tells the model of a call the user did not allow, and lets it say so", async () => {
      useModel([callsDeleteNotes()])
      await run(submit("Delete the note on frogs"))

      const { prompts } = useModel([says("I did not delete it.")])
      await run(decide(false))

      expect(deleteNotes).not.toHaveBeenCalled()
      expect(waitingCall()).toMatchObject({ state: "output-denied" })
      expect(toolResultsIn(prompts[0]!)).toEqual([DECLINED_CALL_NOTE])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("takes a new message in place of an answer as the user's no", async () => {
      useModel([callsDeleteNotes()])
      await run(submit("Delete the note on frogs"))

      const { prompts } = useModel([says("Sure, about toads:")])
      const { record } = await run(submit("Never mind, tell me about toads"))

      expect(deleteNotes).not.toHaveBeenCalled()
      const declined = record.messages[1]!
      expect(declined.metadata?.turn).toEqual({ status: "stopped" })
      expect(declined.parts.find((part) => "toolCallId" in part)).toMatchObject({
        state: "output-denied",
      })
      expect(toolResultsIn(prompts[0]!)).toEqual([DECLINED_CALL_NOTE])
    })

    it("runs what the step's other calls did once, and waits only on the one that asks", async () => {
      useModel([callsDeleteNotes(true)])
      await run(submit("Read the page, then delete the note on frogs"))

      expect(state.readPage).toHaveBeenCalledTimes(1)
      expect(lastAnswer().metadata?.turn).toEqual({ status: "waiting" })

      useModel([says("Done.")])
      await run(decide(true))
      expect(state.readPage).toHaveBeenCalledTimes(1)
      expect(deleteNotes).toHaveBeenCalledTimes(1)
    })

    it("runs a call without asking once the user lets the tool run", async () => {
      state.choices = { delete_notes: "allow" }
      useModel([callsDeleteNotes(), says("Deleted it.")])
      await run(submit("Delete the note on frogs"))

      expect(deleteNotes).toHaveBeenCalledTimes(1)
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("asks before a call the user wants to be asked about, one that only reads too", async () => {
      state.choices = { read_page: "ask" }
      useModel([callsReadPage()])
      await run(submit("Which frog is the largest?"))

      expect(state.readPage).not.toHaveBeenCalled()
      expect(lastAnswer().metadata?.turn).toEqual({ status: "waiting" })
    })

    it.each([
      ["allow", true],
      ["ask", false],
      ["off", false],
    ] as const)(
      "lets an AI action it tries have the page's text as it may read it itself: %s",
      async (choice, mayReadPage) => {
        state.choices = { read_page: choice }
        useModel([says("Hello.")])
        await run(submit("Hi"))

        expect(createActionTools).toHaveBeenLastCalledWith(expect.objectContaining({ mayReadPage }))
      },
    )

    it("does not give the model a tool the user keeps from it", async () => {
      state.choices = { delete_notes: "off" }
      const { toolNames } = useModel([says("Hello.")])
      await run(submit("Hi"))

      expect(toolNames[0]).toEqual(["read_page"])
    })

    // Told to read the page without the tool, a model calls it all the same;
    // told nothing of why it has no notebook tools, it tells a user who is
    // signed in to sign in.
    it("tells the model why it has no tool for the page or the notebooks, when the user turned them off", async () => {
      state.choices = { delete_notes: "off", read_page: "off" }
      const { prompts, toolNames } = useModel([says("Hello.")])
      await run(submit("Hi"))

      expect(toolNames[0]).toEqual([])
      expect(prompts[0]![0]).toEqual({
        role: "system",
        content: chatSystemPrompt([], { notebookTools: ["delete_notes"] }),
      })
    })

    /** A step that thinks, its provider signing what it thought, then calls delete_notes. */
    const thinksThenDeletes = (): StreamPart[] => [
      { type: "stream-start", warnings: [] },
      { type: "reasoning-start", id: "r1" },
      { type: "reasoning-delta", id: "r1", delta: "I should delete it." },
      { type: "reasoning-end", id: "r1", providerMetadata: SIGNATURE },
      {
        type: "tool-call",
        toolCallId: "call_d",
        toolName: "delete_notes",
        input: '{"ids":["n1"]}',
      },
      finish("tool-calls"),
    ]

    it("sends back what the provider attached to the answer that waited, to the same model", async () => {
      useModel([thinksThenDeletes()])
      await run(submit("Delete the note on frogs"))

      const { prompts } = useModel([says("Deleted it.")])
      await run(decide(true))

      expect(JSON.stringify(prompts[0])).toContain("sig-1")
      expect(recordsOf(lastAnswer())).toEqual([])
    })

    it("leaves out what the provider attached to the answer that waited once the model changed, and keeps the answer's records", async () => {
      useModel([thinksThenDeletes()])
      await run(submit("Delete the note on frogs"))
      // A record the turn that waited wrote before its step.
      const record = stored()
      const answer = record.messages.at(-1)!
      answer.parts.unshift({
        type: "data-compaction",
        id: "compaction-0",
        data: { state: "done", kind: "trimmed" },
      })
      state.records.set("chat-1", record)

      const { prompts } = useModel([says("Deleted it.")], { key: "another-model" })
      await run(decide(true))

      expect(deleteNotes).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(prompts[0])).not.toContain("sig-1")
      expect(recordsOf(lastAnswer())).toEqual([
        { state: "done", kind: "trimmed" },
        { state: "done", kind: "state" },
      ])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("measures the conversation as its model counted the step that waited", async () => {
      // A step's estimate fits the model 0.4 full, and the step that waited
      // was counted at 4 times its estimate: no room is left for the next.
      useModel(
        [
          [
            ...callsDeleteNotes().slice(0, -1),
            finish("tool-calls", { input: BASE_TOKENS * 100, output: 0 }),
          ],
        ],
        { limits: { tokens: Math.round(BASE_TOKENS * 2.5) } },
      )
      await run(submit("Delete the note on frogs"))
      expect(lastAnswer().metadata?.tokenScale?.scale).toBe(4)

      const { prompts } = useModel([says("Deleted it.")], {
        limits: { tokens: Math.round(BASE_TOKENS * 2.5) },
      })
      await run(decide(true))

      expect(prompts).toHaveLength(0)
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed", kind: "full" })
    })

    it("answers a call the user allowed when the turn fails before running it, and goes on from there when asked to", async () => {
      useModel([callsDeleteNotes()])
      await run(submit("Delete the note on frogs"))

      state.chatModel = new Error("Choose a model for Chat first.")
      await run(decide(true))

      expect(deleteNotes).not.toHaveBeenCalled()
      expect(lastAnswer().metadata?.turn).toMatchObject({ status: "failed" })
      expect(lastAnswer().parts.find((part) => "toolCallId" in part)).toMatchObject({
        toolCallId: "call_d",
        state: "output-error",
        errorText: NOT_RUN_CALL_NOTE,
      })

      const { prompts } = useModel([says("The deletion did not run. Shall I try again?")])
      await run(goOn)
      expect(toolResultsIn(prompts[0]!)).toEqual([NOT_RUN_CALL_NOTE])
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    /** A step that calls delete_notes once a note, each its own call. */
    const deletes = (...ids: string[]): StreamPart[] => [
      { type: "stream-start", warnings: [] },
      ...ids.map(
        (id) =>
          ({
            type: "tool-call",
            toolCallId: `call_${id}`,
            toolName: "delete_notes",
            input: JSON.stringify({ ids: [id] }),
          }) as const,
      ),
      finish("tool-calls"),
    ]
    /** The user's answer to every call that waits, as the panel sends it. */
    const decideAll = (approved: boolean): ChatSendRequest => ({
      type: "send",
      chatId: "chat-1",
      trigger: "decide",
      decisions: lastAnswer().parts.flatMap((part) =>
        "approval" in part && part.approval && part.state === "approval-requested"
          ? [{ approvalId: part.approval.id, approved }]
          : [],
      ),
    })
    const callOf = (toolCallId: string) =>
      lastAnswer().parts.find((part) => "toolCallId" in part && part.toolCallId === toolCallId)

    it("says a call the user allowed never ran when they stop the answer before it gets to it", async () => {
      useModel([deletes("n1", "n2")])
      await run(submit("Delete both notes"))

      const stop = new AbortController()
      deleteNotes.mockImplementationOnce(
        async (_args, options) =>
          await new Promise((_resolve, reject) => {
            options?.abortSignal?.addEventListener("abort", () =>
              reject(new Error("The request was cut")),
            )
          }),
      )
      const { prompts } = useModel([])
      const { done } = start(decideAll(true), stop.signal)
      await vi.waitFor(() => expect(deleteNotes).toHaveBeenCalledTimes(1))
      stop.abort()
      await done

      expect(prompts).toEqual([])
      expect(deleteNotes).toHaveBeenCalledTimes(1)
      expect(lastAnswer().metadata?.turn).toEqual({ status: "stopped" })
      // The first was cut short and may have gone through; the second never began.
      expect(callOf("call_n1")).toMatchObject({
        state: "output-available",
        output: { text: STOPPED_CALL_NOTE, isError: true },
      })
      expect(callOf("call_n2")).toMatchObject({
        state: "output-error",
        errorText: STOPPED_NOT_RUN_CALL_NOTE,
      })
    })

    it("says a call the user allowed never ran when they stop the answer before it has its tools", async () => {
      useModel([callsDeleteNotes()])
      await run(submit("Delete the note on frogs"))

      const stop = new AbortController()
      let listing = false
      state.listTools = async (signal) => {
        listing = true
        return await new Promise((resolve) => signal.addEventListener("abort", () => resolve(null)))
      }
      const { prompts } = useModel([])
      const { done } = start(decide(true), stop.signal)
      await vi.waitFor(() => expect(listing).toBe(true))
      stop.abort()
      await done

      expect(prompts).toEqual([])
      expect(deleteNotes).not.toHaveBeenCalled()
      expect(lastAnswer().metadata?.turn).toEqual({ status: "stopped" })
      expect(callOf("call_d")).toMatchObject({
        state: "output-error",
        errorText: STOPPED_NOT_RUN_CALL_NOTE,
      })
    })

    // The same conversation open in two windows: the user answered in one,
    // and the other still shows the card the turn has gone past.
    it("does nothing for decisions from a card the turn has gone past", async () => {
      useModel([callsDeleteNotes()])
      await run(submit("Delete the note on frogs"))
      const stale = decide(true)
      useModel([deletes("n2")])
      await run(stale)
      expect(lastAnswer().metadata?.turn).toEqual({ status: "waiting" })
      const before = stored()

      const { chunks } = await run(stale)
      expect(chunks).toEqual([])
      expect(stored()).toEqual(before)
      expect(deleteNotes).toHaveBeenCalledTimes(1)
      expect(callOf("call_n2")).toMatchObject({ state: "approval-requested" })
    })

    // Taken in whole, the page left no room for the step after it: the turn ended as full.
    it("counts the inputs of the calls the user allowed in the room their results are taken into", async () => {
      state.choices = { read_page: "ask" }
      state.readPage = vi.fn<ReadPage>(async () => page(1_000))
      // Room for the page's 3,000 characters, and not with the deletion's 3,000 beside it.
      const limits = { tokens: 1_000_000, chars: Math.round((SYSTEM.length + 3_600) / 0.92) }
      useModel(
        [
          [
            { type: "stream-start", warnings: [] },
            { type: "tool-call", toolCallId: "call_r", toolName: "read_page", input: "{}" },
            {
              type: "tool-call",
              toolCallId: "call_d",
              toolName: "delete_notes",
              input: JSON.stringify({ ids: ["n".repeat(3_000)] }),
            },
            finish("tool-calls"),
          ],
        ],
        { limits },
      )
      await run(submit("Read the page, then delete the note on frogs"))

      useModel([says("Done.")], { limits })
      await run(decideAll(true))

      expect(state.readPage).toHaveBeenCalledTimes(1)
      expect(deleteNotes).toHaveBeenCalledTimes(1)
      const read = callOf("call_r")
      expect(read).toMatchObject({ state: "output-available" })
      expect(JSON.stringify(read)).toContain("room")
      expect(lastAnswer().metadata?.turn).toEqual({ status: "done" })
    })

    it("does nothing for a decision when no answer waits", async () => {
      useModel([says("Hello.")])
      await run(submit("Hi"))
      const before = stored()

      const { chunks } = await run({
        type: "send",
        chatId: "chat-1",
        trigger: "decide",
        decisions: [{ approvalId: "gone", approved: true }],
      })
      expect(chunks).toEqual([])
      expect(stored()).toEqual(before)
    })
  })
})
