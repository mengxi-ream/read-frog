import type { ModelMessage } from "ai"
import {
  HOSTED_AI_CHAT_STEP_LIMITS,
  HOSTED_AI_CHAT_STEP_MAX_LIMITS,
  HostedAiChatStepInputSchema,
} from "@read-frog/api-contract"
import { describe, expect, it } from "vitest"
import { bytesToBase64 } from "@/utils/base64"
import {
  hostedChatLimits,
  hostedStepLimits,
  isHostedChatPlan,
  measureContext,
  roomLeft,
  OWN_PROVIDER_CHAT_LIMITS,
  tokenScale,
  usedFraction,
  withTokenScale,
} from "../budget"
import { base64Length, CHAT_STEP_IMAGE_BYTES } from "../images"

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
    const most = HOSTED_AI_CHAT_STEP_MAX_LIMITS.chars
    const fill = most - 1_000
    const fits = [user("u".repeat(fill))]
    const over = [user("u".repeat(fill + 1))]
    const toStep = (messages: ModelMessage[]) => ({
      model: "claude-haiku-5-5",
      modelTier: "normal",
      requestId: "00000000-0000-4000-8000-000000000000",
      conversationId: "c1",
      messages: [{ role: "system", content: system }, ...messages],
    })

    expect(measureContext(system, fits).chars).toBe(most)
    expect(HostedAiChatStepInputSchema.safeParse(toStep(fits)).success).toBe(true)
    expect(measureContext(system, over).chars).toBe(most + 1)
    expect(HostedAiChatStepInputSchema.safeParse(toStep(over)).success).toBe(false)
  })
})

describe("usedFraction", () => {
  it("is the fullest of the limits", () => {
    const messages = Array.from({ length: HOSTED_AI_CHAT_STEP_LIMITS.free.messages / 2 - 1 }, () =>
      user("hi"),
    )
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

describe("roomLeft", () => {
  const size = (tokens: number, chars = 0) => ({
    messages: 1,
    chars,
    optionChars: 0,
    jsonValues: 0,
    tokens,
    imageBytes: 0,
  })
  const NO_END = Number.POSITIVE_INFINITY

  it("is what is left of the fraction of the token limit, in tokens as they are estimated", () => {
    expect(roomLeft(size(1_000), { tokens: 10_000 }, { fraction: 0.9, scale: 1 })).toEqual({
      tokens: 8_000,
      chars: NO_END,
    })
  })

  it("is less for a model that counts more tokens than are estimated", () => {
    // The limit is the model's count: at two of its tokens an estimated one, half fit.
    expect(roomLeft(size(1_000), { tokens: 10_000 }, { fraction: 0.9, scale: 2 }).tokens).toBe(
      3_500,
    )
  })

  it("is below nothing for a conversation that is already past the fraction", () => {
    expect(
      roomLeft(size(9_500), { tokens: 10_000 }, { fraction: 0.9, scale: 1 }).tokens,
    ).toBeLessThan(0)
  })

  // A Built-in AI step is held to a number of characters as well. GPT-6 Luna counts a
  // token per five characters of English, so its characters run out before its tokens.
  it("is also what is left of the fraction of the character limit, which no scale changes", () => {
    expect(
      roomLeft(
        size(1_000, 20_000),
        { tokens: 30_000, chars: 96_000 },
        { fraction: 0.5, scale: 0.5 },
      ),
    ).toEqual({ tokens: 29_000, chars: 28_000 })
  })
})

describe("hostedStepLimits", () => {
  it("takes the images a step may carry as the server names them", () => {
    expect(hostedStepLimits(HOSTED_AI_CHAT_STEP_LIMITS.free).imageBytes).toBe(
      HOSTED_AI_CHAT_STEP_LIMITS.free.imageBytes,
    )
  })

  it("leaves out the 0 of a server from before images, which serves no model that reads them", () => {
    expect(hostedStepLimits({ ...HOSTED_AI_CHAT_STEP_LIMITS.free, imageBytes: 0 })).toEqual({
      messages: 200,
      chars: 96_000,
      optionChars: 64_000,
      jsonValues: 16_384,
    })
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

  it("holds each plan to what the server takes of its step", () => {
    const { tokens: _free, ...free } = hostedChatLimits("free")
    expect(free).toEqual({
      messages: 200,
      chars: 96_000,
      optionChars: 64_000,
      jsonValues: 16_384,
      imageBytes: 4 * 1024 * 1024,
    })
    for (const plan of ["pro", "ultra"] as const) {
      const { tokens: _paid, ...paid } = hostedChatLimits(plan)
      expect(paid).toEqual(hostedStepLimits(HOSTED_AI_CHAT_STEP_LIMITS[plan]))
      expect(paid.chars).toBeGreaterThan(free.chars!)
      // Images weigh the same on every plan, and on the user's own providers.
      expect(paid.imageBytes).toBe(free.imageBytes)
    }
    expect(OWN_PROVIDER_CHAT_LIMITS.imageBytes).toBe(free.imageBytes)
    expect(CHAT_STEP_IMAGE_BYTES).toBe(free.imageBytes)
  })

  // By the estimate, 90,000 tokens of English are some 270,000 characters:
  // past Free's 96,000 and short of a paid plan's 600,000, so a paid
  // conversation is not cut by the characters a Free step is held to.
  it("ends an English conversation on a paid plan by its tokens", () => {
    const limits = hostedChatLimits("pro")
    const english = measureContext("", [user("frog ".repeat(54_000))])
    expect(english.tokens / limits.tokens!).toBeCloseTo(1, 2)
    expect(english.chars / limits.chars!).toBeLessThan(0.5)
    expect(usedFraction(english, limits)).toBeCloseTo(1, 2)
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
  const size = {
    messages: 2,
    chars: 12_000,
    optionChars: 0,
    jsonValues: 21,
    tokens: 4_000,
    imageBytes: 0,
  }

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

describe("measureContext of images", () => {
  /** A WebP image this size, as Chat keeps one: its header, then `padding` bytes. */
  function webp(width: number, height: number, padding = 3_000): Uint8Array {
    const data = new Uint8Array(30 + padding)
    for (const [offset, text] of [
      [0, "RIFF"],
      [8, "WEBP"],
      [12, "VP8X"],
    ] as const) {
      for (let index = 0; index < text.length; index++) {
        data[offset + index] = text.charCodeAt(index)
      }
    }
    for (const [offset, value] of [
      [24, width - 1],
      [27, height - 1],
    ] as const) {
      data[offset] = value & 0xff
      data[offset + 1] = (value >> 8) & 0xff
      data[offset + 2] = (value >> 16) & 0xff
    }
    return data
  }

  const asking = (...images: (Uint8Array | string)[]): ModelMessage => ({
    role: "user",
    content: [
      ...images.map((data) => ({ type: "file" as const, mediaType: "image/webp", data })),
      { type: "text", text: "Which frog is this?" },
    ],
  })
  const textOnly = measureContext("", [asking()])

  it("counts an image as its model counts it, and as the base64 a step carries it in", () => {
    const image = webp(1568, 882)
    const claude = measureContext("", [asking(image)])
    expect(claude.tokens - textOnly.tokens).toBe(56 * 32)
    expect(claude.imageBytes).toBe(base64Length(image.length))
    expect(claude.chars).toBe(textOnly.chars)

    const luna = measureContext("", [asking(image)], [], "openai")
    expect(luna.tokens - textOnly.tokens).toBe(Math.ceil(49 * 28 * 1.2))

    // As OpenAI counts it for GPT-4o mini: the scale learned from that count
    // stays at 1, where Luna's count would have it at 4.
    const mini = measureContext("", [asking(image)], [], "gpt-4o-mini")
    const counted = textOnly.tokens + 2_833 + 6 * 5_667
    expect(tokenScale(counted, mini.tokens)).toBe(1)
    expect(tokenScale(counted, luna.tokens)).toBe(4)
  })

  it("measures an image sent as base64 as it measures its bytes", () => {
    const image = webp(1568, 882)
    expect(measureContext("", [asking(bytesToBase64(image))])).toEqual(
      measureContext("", [asking(image)]),
    )
  })

  it("counts an image it cannot read the size of at the largest an image is kept at", () => {
    const png = new Uint8Array(3_000)
    expect(measureContext("", [asking(png)]).tokens - textOnly.tokens).toBe(56 * 56)
  })

  it("weighs an image as one value of JSON, whatever its size", () => {
    expect(measureContext("", [asking(webp(10, 10, 100_000))]).jsonValues).toBe(
      measureContext("", [asking(webp(10, 10, 0))]).jsonValues,
    )
  })

  it("fills a step by the bytes of its images alone", () => {
    // Some 900 KB of base64 each.
    const photo = webp(1200, 900, 675_000)
    const size = measureContext("", [asking(photo, photo, photo, photo)])
    expect(usedFraction(size, OWN_PROVIDER_CHAT_LIMITS)).toBeCloseTo(
      size.imageBytes / CHAT_STEP_IMAGE_BYTES,
      5,
    )
    expect(usedFraction(size, OWN_PROVIDER_CHAT_LIMITS)).toBeGreaterThan(0.8)
  })
})
