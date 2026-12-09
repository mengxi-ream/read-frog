import type { ModelMessage } from "ai"
import { describe, expect, it } from "vitest"
import {
  appendPartialAnswer,
  clipToolResults,
  contextFingerprint,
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
    const [, , tool] = clipToolResults([user("q"), ...toolTurn("call_1", long)], 2_000)
    const output = (tool as Extract<ModelMessage, { role: "tool" }>).content[0]
    expect(output).toMatchObject({ type: "tool-result" })
    const value = (output as { output: { value: string } }).output.value
    expect(value.startsWith("x".repeat(2_000))).toBe(true)
    expect(value).toContain("Run the tool again if you need the rest")
    expect(value.length).toBeLessThan(2_200)
  })

  it("leaves a short result as it is, the same object", () => {
    const messages = [user("q"), ...toolTurn("call_1", "short")]
    const clipped = clipToolResults(messages, 2_000)
    expect((clipped[2] as { content: unknown[] }).content[0]).toEqual(
      (messages[2] as { content: unknown[] }).content[0],
    )
  })

  it("keeps the results the model has not read yet when asked to", () => {
    const messages = [user("q"), ...toolTurn("call_1", long), ...toolTurn("call_2", long)]
    const clipped = clipToolResults(messages, 100, { keepLastToolMessage: true })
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

describe("appendPartialAnswer", () => {
  it("adds what was written as a plain answer", () => {
    expect(appendPartialAnswer([user("q")], "Frogs are")).toEqual([
      user("q"),
      { role: "assistant", content: [{ type: "text", text: "Frogs are" }] },
    ])
  })

  it("adds nothing for a step that had written nothing", () => {
    expect(appendPartialAnswer([user("q")], "  \n")).toEqual([user("q")])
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
