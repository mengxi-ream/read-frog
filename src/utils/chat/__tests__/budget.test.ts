import type { ModelMessage } from "ai"
import {
  HOSTED_AI_CHAT_MAX_CHARS,
  HOSTED_AI_CHAT_MAX_MESSAGES,
  HostedAiChatStepInputSchema,
} from "@read-frog/api-contract"
import { describe, expect, it } from "vitest"
import {
  estimateTokens,
  halveLimits,
  HOSTED_CHAT_LIMITS,
  measureContext,
  OWN_PROVIDER_CHAT_LIMITS,
  usedFraction,
} from "../budget"

const user = (text: string): ModelMessage => ({ role: "user", content: [{ type: "text", text }] })

const toolTurn = (input: unknown, result: string): ModelMessage[] => [
  {
    role: "assistant",
    content: [
      {
        type: "reasoning",
        text: "thinking",
        providerOptions: { anthropic: { signature: "s".repeat(1_200) } },
      },
      { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "call_1",
        toolName: "read_page",
        output: { type: "text", value: result },
      },
    ],
  },
]

describe("measureContext", () => {
  it("counts the system prompt as a message and as characters", () => {
    const size = measureContext("system", [user("hello")])
    expect(size.messages).toBe(2)
    expect(size.chars).toBe("system".length + "hello".length)
    expect(size.optionChars).toBe(0)
  })

  it("counts tool input and output as the JSON a step carries, and providerOptions apart", () => {
    const input = { part: 2 }
    const size = measureContext("", [user("q"), ...toolTurn(input, "page text")])
    expect(size.chars).toBe(
      "q".length +
        "thinking".length +
        JSON.stringify(input).length +
        JSON.stringify({ type: "text", value: "page text" }).length,
    )
    expect(size.optionChars).toBe(
      JSON.stringify({ anthropic: { signature: "s".repeat(1_200) } }).length,
    )
  })

  // The numbers Built-in AI refuses a step by are the contract's; a count that
  // ran under them would send steps the server then refuses.
  it("never counts fewer characters than the contract's own check allows", () => {
    const system = "s".repeat(1_000)
    const fill = HOSTED_AI_CHAT_MAX_CHARS - 1_000
    const fits = [user("u".repeat(fill))]
    const over = [user("u".repeat(fill + 1))]
    const toStep = (messages: ModelMessage[]) => ({
      model: "claude-haiku-5-5",
      modelTier: "normal",
      requestId: "00000000-0000-4000-8000-000000000000",
      conversationId: "c1",
      messages: [{ role: "system", content: system }, ...messages],
    })

    expect(measureContext(system, fits).chars).toBe(HOSTED_AI_CHAT_MAX_CHARS)
    expect(HostedAiChatStepInputSchema.safeParse(toStep(fits)).success).toBe(true)
    expect(measureContext(system, over).chars).toBe(HOSTED_AI_CHAT_MAX_CHARS + 1)
    expect(HostedAiChatStepInputSchema.safeParse(toStep(over)).success).toBe(false)
  })
})

describe("usedFraction", () => {
  it("is the fullest of the limits", () => {
    const messages = Array.from({ length: HOSTED_AI_CHAT_MAX_MESSAGES / 2 - 1 }, () => user("hi"))
    // Half the messages a step may carry, and next to none of its characters.
    expect(usedFraction(measureContext("s", messages), HOSTED_CHAT_LIMITS)).toBeCloseTo(0.5, 2)
  })

  it("reads only tokens for the user's own providers", () => {
    const size = measureContext("", [user("word ".repeat(72_000))])
    expect(usedFraction(size, OWN_PROVIDER_CHAT_LIMITS)).toBeGreaterThan(1)
    expect(
      usedFraction(measureContext("", [user("short")]), OWN_PROVIDER_CHAT_LIMITS),
    ).toBeLessThan(0.001)
  })
})

describe("halveLimits", () => {
  const size = { messages: 0, chars: 0, optionChars: 0, jsonValues: 0, tokens: 0 }

  it("is half of what the refused step held, for a model that takes less than was assumed", () => {
    expect(halveLimits({ tokens: 80_000 }, { ...size, tokens: 30_000 })).toEqual({ tokens: 15_000 })
  })

  it("is half of the limit for a step that was over it", () => {
    expect(halveLimits({ tokens: 5_000 }, { ...size, tokens: 9_000 })).toEqual({ tokens: 2_500 })
  })

  it("lowers every unit alike, so a step keeps room in the ones it had hardly used", () => {
    // Refused at 80% of the characters, with 14 messages of the 200 allowed.
    const refused = { ...size, messages: 14, chars: 76_800, optionChars: 300, jsonValues: 2_000 }
    const halved = halveLimits(HOSTED_CHAT_LIMITS, refused)

    expect(halved.chars).toBe(refused.chars / 2)
    expect(halved.messages).toBe(80)
    expect(halved.optionChars).toBe(25_600)
    // The turn's own messages, which nothing can cut, still fit.
    expect(usedFraction({ ...refused, chars: 0 }, halved)).toBeLessThan(0.5)
  })
})

describe("estimateTokens", () => {
  it("counts CJK text by the character and other text by about four characters a token", () => {
    expect(estimateTokens("学".repeat(100))).toBe(120)
    expect(estimateTokens("a".repeat(360))).toBe(100)
  })

  it("does not run under what real text takes", () => {
    // 9 tokens in every tokenizer of the models Chat runs on.
    expect(estimateTokens("The quick brown fox jumps over the lazy dog")).toBeGreaterThanOrEqual(9)
  })
})
