import type { ModelMessage } from "ai"
import { validateModelMessages } from "ai"
import { describe, expect, it } from "vitest"
import {
  CLEARED_RESULT_NOTE,
  contextFingerprint,
  leaveOutLargeToolResults,
  stripProviderState,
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

describe("leaveOutLargeToolResults", () => {
  const long = "x".repeat(5_000)
  const outputOf = (message: ModelMessage | undefined) =>
    (message as { content: { output: { type: string; value: string } }[] }).content[0]!.output

  // Its first part alone would read as all the model had been given.
  it("gives a line for a long result, and none of it", () => {
    const [, , tool] = leaveOutLargeToolResults([user("q"), ...toolTurn("call_1", long)], 650)
    const { type, value } = outputOf(tool)
    expect(type).toBe("text")
    expect(value).toBe(CLEARED_RESULT_NOTE)
  })

  it("measures in tokens, so a Chinese result goes at a third of the characters an English one does", () => {
    const results = (text: string) =>
      outputOf(leaveOutLargeToolResults([user("q"), ...toolTurn("call_1", text)], 650)[2]).value
    expect(results("蛙".repeat(650))).toBe("蛙".repeat(650))
    expect(results("蛙".repeat(651))).not.toContain("蛙")
    expect(results("x".repeat(1_950))).toBe("x".repeat(1_950))
  })

  it("leaves a short result as it is, the same object", () => {
    const messages = [user("q"), ...toolTurn("call_1", "short")]
    const kept = leaveOutLargeToolResults(messages, 650)
    expect(kept[2]).toBe(messages[2])
  })

  it("leaves a provider's own tool result in its answer as it is", () => {
    const search: ModelMessage = {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "srvtoolu_1",
          toolName: "web_search",
          input: { query: "frogs" },
          providerExecuted: true,
        },
        {
          type: "tool-result",
          toolCallId: "srvtoolu_1",
          toolName: "web_search",
          output: { type: "json", value: [{ url: "https://frogs.example", title: long }] },
        },
        { type: "text", text: "Frogs are amphibians." },
      ],
    }
    expect(leaveOutLargeToolResults([user("q"), search], 100)[1]).toBe(search)
  })

  it("keeps every call with its result, and changes nothing else", () => {
    const messages = [
      user("q"),
      ...toolTurn("call_1", long),
      answer("a"),
      user("q2"),
      ...toolTurn("call_2", "short"),
    ]
    const kept = leaveOutLargeToolResults(messages, 650)
    expect(validateModelMessages({ messages: kept, previousMessages: messages }).issues).toEqual([])
    expect(kept.filter((message, index) => message !== messages[index])).toEqual([
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call_1",
            toolName: "read_page",
            output: { type: "text", value: CLEARED_RESULT_NOTE },
          },
        ],
      },
    ])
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
    expect(outputOf(leaveOutLargeToolResults(messages, 100)[0]).type).toBe("error-text")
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
