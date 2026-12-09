import type { ModelMessage } from "ai"
import { describe, expect, it } from "vitest"
import {
  clipToolResults,
  contextFingerprint,
  endStoppedTurn,
  endUnfinishedTurn,
  hasClippedToolResult,
  hasUnansweredToolCall,
  stripProviderState,
  truncateAfterLastUser,
} from "../context"

const SIGNATURE = { anthropic: { signature: "sig" } }

const user = (text: string): ModelMessage => ({ role: "user", content: [{ type: "text", text }] })

const toolTurn = (id: string, result: string): ModelMessage[] => [
  {
    role: "assistant",
    content: [
      { type: "reasoning", text: "Let me read the page.", providerOptions: SIGNATURE },
      {
        type: "tool-call",
        toolCallId: id,
        toolName: "read_page",
        input: {},
        providerOptions: { openai: { itemId: "fc_1" } },
      },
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

const answer = (text: string): ModelMessage => ({
  role: "assistant",
  content: [
    { type: "reasoning", text: "Now I know.", providerOptions: SIGNATURE },
    { type: "text", text, providerOptions: { openai: { itemId: "msg_1" } } },
  ],
})

describe("stripProviderState", () => {
  it("removes reasoning and every providerOptions, and nothing else", () => {
    const stripped = stripProviderState([
      user("What is on the page?"),
      ...toolTurn("call_1", "page text"),
      answer("It is about frogs."),
    ])
    expect(stripped).toEqual([
      user("What is on the page?"),
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: {} }],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call_1",
            toolName: "read_page",
            output: { type: "text", value: "page text" },
          },
        ],
      },
      { role: "assistant", content: [{ type: "text", text: "It is about frogs." }] },
    ])
    expect(JSON.stringify(stripped)).not.toContain("providerOptions")
  })

  // The Anthropic provider adds one to each of its answers (`anthropic.message_start`).
  it("removes a provider's own content parts", () => {
    const stripped = stripProviderState([
      user("Hi"),
      {
        role: "assistant",
        content: [
          {
            type: "custom",
            kind: "anthropic.message_start",
            providerOptions: { anthropic: { id: "msg_1", model: "claude-haiku-5-5" } },
          },
          { type: "text", text: "Hello." },
        ],
      },
    ])
    expect(stripped).toEqual([
      user("Hi"),
      { role: "assistant", content: [{ type: "text", text: "Hello." }] },
    ])
  })

  it("drops an answer that was only reasoning", () => {
    const stripped = stripProviderState([
      user("Hi"),
      {
        role: "assistant",
        content: [{ type: "reasoning", text: "…", providerOptions: SIGNATURE }],
      },
    ])
    expect(stripped).toEqual([user("Hi")])
  })

  it("removes a message's own providerOptions too", () => {
    const [message] = stripProviderState([
      { ...user("Hi"), providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } },
    ])
    expect(message).toEqual(user("Hi"))
  })

  it("leaves the messages it was given as they were", () => {
    const messages = [user("Hi"), answer("Hello")]
    const before = structuredClone(messages)
    stripProviderState(messages)
    expect(messages).toEqual(before)
  })
})

describe("clipToolResults", () => {
  const long = "x".repeat(5_000)

  it("cuts a long result and says the tool can be run again", () => {
    const [, , tool] = clipToolResults([user("q"), ...toolTurn("call_1", long)], 650)
    const output = (tool as Extract<ModelMessage, { role: "tool" }>).content[0]
    expect(output).toMatchObject({ type: "tool-result" })
    const value = (output as { output: { value: string } }).output.value
    // 650 tokens of English.
    expect(value.startsWith("x".repeat(1_950))).toBe(true)
    expect(value).toContain("Run the tool again if you need the rest")
    expect(value.length).toBeLessThan(2_200)
  })

  it("cuts by tokens, so Chinese keeps a third of the characters English does", () => {
    const chinese = "蛙".repeat(5_000)
    const [, , tool] = clipToolResults([user("q"), ...toolTurn("call_1", chinese)], 650)
    const value = (tool as { content: { output: { value: string } }[] }).content[0]!.output.value
    expect(value.startsWith("蛙".repeat(650))).toBe(true)
    expect(value.startsWith("蛙".repeat(651))).toBe(false)
    expect(value).toContain("Run the tool again if you need the rest")
  })

  it("leaves a short result as it is, the same object", () => {
    const messages = [user("q"), ...toolTurn("call_1", "short")]
    const clipped = clipToolResults(messages, 650)
    expect((clipped[2] as { content: unknown[] }).content[0]).toEqual(
      (messages[2] as { content: unknown[] }).content[0],
    )
  })

  it("keeps the results the model has not read yet when asked to", () => {
    const messages = [user("q"), ...toolTurn("call_1", long), ...toolTurn("call_2", long)]
    const clipped = clipToolResults(messages, 30, { keepLastToolMessage: true })
    const value = (index: number) =>
      (clipped[index] as { content: { output: { value: string } }[] }).content[0]!.output.value
    expect(value(2).length).toBeLessThan(300)
    expect(value(4)).toBe(long)
  })

  it("keeps a failed result a failure", () => {
    const messages: ModelMessage[] = [
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call_1",
            toolName: "read_page",
            output: { type: "error-text", value: long },
          },
        ],
      },
    ]
    const [tool] = clipToolResults(messages, 100)
    expect((tool as { content: { output: { type: string } }[] }).content[0]!.output.type).toBe(
      "error-text",
    )
  })
})

describe("hasClippedToolResult", () => {
  const messages = [user("first"), ...toolTurn("call_1", "page ".repeat(2_000)), user("second")]

  it("tells a conversation with a tool result that was cut from one with every result whole", () => {
    expect(hasClippedToolResult(messages)).toBe(false)
    expect(hasClippedToolResult(clipToolResults(messages, 650))).toBe(true)
    // Short enough to stay as it is.
    expect(hasClippedToolResult(clipToolResults(messages, 4_000))).toBe(false)
  })

  it("finds a failed call's result that was cut too", () => {
    const failed = messages.map((message) =>
      message.role === "tool"
        ? {
            ...message,
            content: message.content.map((part) =>
              part.type === "tool-result"
                ? { ...part, output: { type: "error-text" as const, value: "no ".repeat(3_000) } }
                : part,
            ),
          }
        : message,
    )
    expect(hasClippedToolResult(failed)).toBe(false)
    expect(hasClippedToolResult(clipToolResults(failed, 650))).toBe(true)
  })
})

describe("truncateAfterLastUser", () => {
  it("drops the answer to the last question and keeps everything before it", () => {
    const messages = [
      user("first"),
      answer("one"),
      user("second"),
      ...toolTurn("call_1", "page"),
      answer("two"),
    ]
    expect(truncateAfterLastUser(messages)).toEqual(messages.slice(0, 3))
  })

  it("keeps the earlier messages the same objects, reasoning included", () => {
    const first = answer("one")
    const truncated = truncateAfterLastUser([user("first"), first, user("second"), answer("two")])
    expect(truncated[1]).toBe(first)
  })
})

describe("endStoppedTurn", () => {
  const STOPPED_HERE = {
    role: "assistant",
    content: [{ type: "text", text: expect.stringContaining("stopped") }],
  }

  it("adds what was written as a plain answer", () => {
    expect(endStoppedTurn([user("q")], { text: "Frogs are", calls: [] })).toEqual([
      user("q"),
      { role: "assistant", content: [{ type: "text", text: "Frogs are" }] },
    ])
  })

  it("adds nothing to a question whose answer had not begun", () => {
    expect(endStoppedTurn([user("q")], null)).toEqual([user("q")])
    expect(endStoppedTurn([user("q")], { text: "  \n", calls: [] })).toEqual([user("q")])
  })

  // The step that ran the tools is over and saved; the next one had written
  // nothing yet, or had not begun. The turn must not stay on its tool results.
  it.each([
    ["between two steps", null],
    ["while the next step had only thought", { text: "", calls: [] }],
  ])("ends a turn stopped %s", (_when, step) => {
    const before = [user("q"), ...toolTurn("call_1", "page text")]
    const ended = endStoppedTurn(before, step)
    expect(ended).toEqual([...before, STOPPED_HERE])
    // The steps that finished go back as they were, reasoning included.
    expect(ended[1]).toBe(before[1])
  })

  it("ends a turn on what its last step wrote after reading, with nothing added", () => {
    const before = [user("q"), ...toolTurn("call_1", "page text")]
    expect(endStoppedTurn(before, { text: "The page says", calls: [] })).toEqual([
      ...before,
      { role: "assistant", content: [{ type: "text", text: "The page says" }] },
    ])
  })

  it("keeps the calls the step made: what a finished one returned, and that the other was cut off", () => {
    const stopped = endStoppedTurn([user("Save frog")], {
      text: "Saving it.",
      calls: [
        {
          toolCallId: "call_1",
          toolName: "create_notes",
          input: { notes: [{ term: "frog" }] },
          output: { type: "text", value: "Created 1 note." },
        },
        { toolCallId: "call_2", toolName: "delete_notes", input: { ids: ["n1"] } },
      ],
    })

    expect(stopped.slice(1)).toEqual([
      {
        role: "assistant",
        content: [
          { type: "text", text: "Saving it." },
          {
            type: "tool-call",
            toolCallId: "call_1",
            toolName: "create_notes",
            input: { notes: [{ term: "frog" }] },
          },
          {
            type: "tool-call",
            toolCallId: "call_2",
            toolName: "delete_notes",
            input: { ids: ["n1"] },
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call_1",
            toolName: "create_notes",
            output: { type: "text", value: "Created 1 note." },
          },
          {
            type: "tool-result",
            toolCallId: "call_2",
            toolName: "delete_notes",
            output: {
              type: "error-text",
              value: expect.stringContaining("may or may not have taken effect"),
            },
          },
        ],
      },
      // The turn is over: nothing is left for the model to answer in it.
      STOPPED_HERE,
    ])
  })

  it("gives a provider an object for a call whose input was not one", () => {
    const stopped = endStoppedTurn([user("q")], {
      text: "",
      calls: [
        {
          toolCallId: "call_1",
          toolName: "read_page",
          input: '{"part":',
          output: { type: "error-text", value: "Invalid input for tool read_page" },
        },
      ],
    })
    expect(stopped[1]).toEqual({
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: {} }],
    })
  })
})

describe("endUnfinishedTurn", () => {
  it("ends an answer left on its tool results, and does not call it stopped", () => {
    const before = [user("q"), ...toolTurn("call_1", "page text")]
    const ended = endUnfinishedTurn(before)

    expect(ended).toEqual([
      ...before,
      {
        role: "assistant",
        content: [{ type: "text", text: expect.stringContaining("before it was finished") }],
      },
    ])
    expect(JSON.stringify(ended.at(-1))).not.toContain("stopped")
    // What the answer had done goes back as it was, reasoning included.
    expect(ended[1]).toBe(before[1])
  })

  it("adds nothing to a conversation that ends on an answer or on a question", () => {
    const answered = [user("q"), { role: "assistant", content: "An answer." } as ModelMessage]
    expect(endUnfinishedTurn(answered)).toEqual(answered)
    expect(endUnfinishedTurn([user("q")])).toEqual([user("q")])
    expect(endUnfinishedTurn([])).toEqual([])
  })
})

describe("hasUnansweredToolCall", () => {
  it("finds a call that nothing answers, among calls that were answered too", () => {
    const [call] = toolTurn("call_2", "")
    expect(hasUnansweredToolCall([call!])).toBe(true)
    expect(hasUnansweredToolCall([...toolTurn("call_1", "Page text"), call!])).toBe(true)
  })

  it("finds none where every call has its result, or nothing was called", () => {
    expect(hasUnansweredToolCall(toolTurn("call_1", "Page text"))).toBe(false)
    expect(hasUnansweredToolCall([user("q"), answer("An answer.")])).toBe(false)
    expect(hasUnansweredToolCall([{ role: "assistant", content: "An answer." }])).toBe(false)
  })
})

describe("contextFingerprint", () => {
  const base = { model: "claude", system: "You are…", tools: [{ name: "read_page" }] }

  it("is the same for the same model, prompt and tools", () => {
    expect(contextFingerprint(base)).toBe(contextFingerprint(structuredClone(base)))
  })

  it.each([
    ["model", { ...base, model: "gpt" }],
    ["system prompt", { ...base, system: "You are not…" }],
    ["tools", { ...base, tools: [{ name: "read_page" }, { name: "notes_create" }] }],
  ])("changes with the %s", (_what, changed) => {
    expect(contextFingerprint(changed)).not.toBe(contextFingerprint(base))
  })
})
