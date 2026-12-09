import type { ModelMessage } from "ai"
import {
  HOSTED_AI_CHAT_MAX_CHARS,
  HOSTED_AI_CHAT_MAX_MESSAGES,
  HostedAiChatStepInputSchema,
} from "@read-frog/api-contract"
import { describe, expect, it } from "vitest"
import {
  halveLimits,
  hostedChatLimits,
  isHostedChatPlan,
  measureContext,
  OWN_PROVIDER_CHAT_LIMITS,
  tokenScale,
  usedFraction,
  withTokenScale,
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
    expect(usedFraction(measureContext("s", messages), hostedChatLimits("free"))).toBeCloseTo(
      0.5,
      2,
    )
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
    const refused = {
      messages: 14,
      chars: 76_800,
      optionChars: 300,
      jsonValues: 2_000,
      tokens: 25_600,
    }
    const halved = halveLimits(hostedChatLimits("pro"), refused)

    expect(halved.chars).toBe(refused.chars / 2)
    expect(halved.messages).toBe(80)
    expect(halved.optionChars).toBe(25_600)
    expect(halved.tokens).toBe(36_000)
    // The turn's own messages, which nothing can cut, still fit.
    expect(usedFraction({ ...refused, chars: 0, tokens: 0 }, halved)).toBeLessThan(0.5)
  })
})

describe("hostedChatLimits", () => {
  it("lets a paid plan's conversation come to three times the tokens of a Free one", () => {
    expect(hostedChatLimits("free").tokens).toBe(30_000)
    expect(hostedChatLimits("pro").tokens).toBe(90_000)
    expect(hostedChatLimits("ultra").tokens).toBe(90_000)
  })

  it("sizes a plan that could not be read as the largest, and holds it to the server's limits too", () => {
    expect(hostedChatLimits(null)).toEqual(hostedChatLimits("ultra"))
  })

  it("holds every plan to what the server takes in one step", () => {
    const { tokens: _free, ...free } = hostedChatLimits("free")
    const { tokens: _ultra, ...ultra } = hostedChatLimits("ultra")
    expect(ultra).toEqual(free)
    expect(free).toEqual({
      messages: HOSTED_AI_CHAT_MAX_MESSAGES,
      chars: HOSTED_AI_CHAT_MAX_CHARS,
      optionChars: 64_000,
      jsonValues: 16_384,
    })
  })

  // English fills a step's characters at a third of them in tokens, Chinese at
  // all of them: only the tokens keep a Chinese conversation to the plan's size.
  it("ends a Chinese conversation by its tokens and an English one on Free by either", () => {
    const limits = hostedChatLimits("free")
    const chinese = measureContext("", [user("蛙".repeat(30_000))])
    expect(chinese.chars / limits.chars!).toBeLessThan(0.32)
    expect(usedFraction(chinese, limits)).toBeCloseTo(1, 2)

    const english = measureContext("", [user("frog ".repeat(18_000))])
    expect(english.tokens / limits.tokens!).toBeCloseTo(1, 2)
    expect(english.chars / limits.chars!).toBeCloseTo(0.94, 2)
  })

  it("knows the plans it has a size for", () => {
    expect(["free", "pro", "ultra"].every(isHostedChatPlan)).toBe(true)
    expect(isHostedChatPlan("team")).toBe(false)
    expect(isHostedChatPlan("toString")).toBe(false)
  })
})

describe("tokenScale", () => {
  it("is what the model counted over what was estimated", () => {
    expect(tokenScale(6_000, 4_000)).toBe(1.5)
    expect(tokenScale(2_560, 4_000)).toBe(0.64)
  })

  it("holds a count that cannot be of the same step to four times the estimate, or a quarter", () => {
    expect(tokenScale(1_000_000, 4_000)).toBe(4)
    expect(tokenScale(3, 4_000)).toBe(0.25)
  })

  it("leaves the estimate as it is when nothing was estimated", () => {
    expect(tokenScale(500, 0)).toBe(1)
  })
})

describe("withTokenScale", () => {
  const size = { messages: 2, chars: 12_000, optionChars: 0, jsonValues: 21, tokens: 4_000 }

  it("brings what the model counted to its count, and scales what was added since alike", () => {
    // Estimated at 4,000 tokens, counted at 6,000.
    const scale = tokenScale(6_000, size.tokens)
    expect(withTokenScale(size, scale).tokens).toBe(6_000)
    // 1,000 more by the estimate are 1,500 as this model counts.
    expect(withTokenScale({ ...size, tokens: 5_000 }, scale).tokens).toBe(7_500)
  })

  it("changes the tokens only", () => {
    expect(withTokenScale(size, 2)).toEqual({ ...size, tokens: 8_000 })
    expect(withTokenScale(size, 1)).toBe(size)
  })
})
