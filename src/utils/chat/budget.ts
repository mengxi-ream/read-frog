import type { ModelMessage } from "ai"
import {
  HOSTED_AI_CHAT_MAX_CHARS,
  HOSTED_AI_CHAT_MAX_JSON_VALUES,
  HOSTED_AI_CHAT_MAX_MESSAGES,
  HOSTED_AI_CHAT_MAX_PROVIDER_OPTIONS_CHARS,
  hostedAiChatJsonValues,
} from "@read-frog/api-contract"

/** How much of a conversation a model step would carry, in every unit something limits. */
export interface ContextSize {
  /** Messages, the system prompt among them. */
  messages: number
  /** Text, reasoning, and tool input and output as JSON: what a Built-in AI step counts. */
  chars: number
  /** `providerOptions` as JSON, such as Claude's thinking signatures. */
  optionChars: number
  /** JSON values as `hostedAiChatJsonValues` weighs them. */
  jsonValues: number
  /** A rough token count: about one a CJK character, one per four of anything else. */
  tokens: number
}

export type ContextLimits = Partial<ContextSize>

/** What one Built-in AI step may carry (`HostedAiChatStepInputSchema`). */
export const HOSTED_CHAT_LIMITS: ContextLimits = {
  messages: HOSTED_AI_CHAT_MAX_MESSAGES,
  chars: HOSTED_AI_CHAT_MAX_CHARS,
  optionChars: HOSTED_AI_CHAT_MAX_PROVIDER_OPTIONS_CHARS,
  jsonValues: HOSTED_AI_CHAT_MAX_JSON_VALUES,
}

/**
 * The user's own providers say nothing of their models' context windows, which
 * run from a few thousand tokens to a million. This fits the 128,000-token
 * windows most current models have, with room for the tools and the answer. A
 * smaller window refuses the request first, and that refusal compacts the
 * conversation too (`getContextRecovery`).
 */
export const OWN_PROVIDER_CHAT_LIMITS: ContextLimits = { tokens: 80_000 }

const CJK = /[　-鿿가-힯豈-﫿＀-￯]/g

export function estimateTokens(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0
  return Math.ceil(cjk * 1.2 + (text.length - cjk) / 3.6)
}

function jsonLength(value: unknown): number {
  if (value === undefined) return 0
  try {
    return JSON.stringify(value)?.length ?? 0
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

/** The texts of a message a step's character limit counts, as the server's `chatMessageChars` does. */
function messageTexts(message: ModelMessage): string[] {
  if (typeof message.content === "string") return [message.content]
  const texts: string[] = []
  for (const part of message.content) {
    switch (part.type) {
      case "text":
      case "reasoning":
        texts.push(part.text)
        break
      case "tool-call":
        texts.push(JSON.stringify(part.input) ?? "")
        break
      case "tool-result":
        texts.push(JSON.stringify(part.output) ?? "")
        break
      default:
        break
    }
  }
  return texts
}

function messageOptionChars(message: ModelMessage): number {
  let chars = jsonLength(message.providerOptions)
  if (typeof message.content !== "string") {
    for (const part of message.content) {
      chars += jsonLength((part as { providerOptions?: unknown }).providerOptions)
    }
  }
  return chars
}

export function measureContext(
  system: string,
  messages: readonly ModelMessage[],
  tools: unknown = [],
): ContextSize {
  let chars = system.length
  let tokens = estimateTokens(system) + estimateTokens(JSON.stringify(tools) ?? "")
  let optionChars = 0
  for (const message of messages) {
    for (const text of messageTexts(message)) {
      chars += text.length
      tokens += estimateTokens(text)
    }
    optionChars += messageOptionChars(message)
  }
  return {
    messages: messages.length + 1,
    chars,
    optionChars,
    jsonValues: hostedAiChatJsonValues(messages) + hostedAiChatJsonValues(tools),
    tokens,
  }
}

/** The fullest of the limits, as a fraction: 1 is exactly at a limit. */
export function usedFraction(size: ContextSize, limits: ContextLimits): number {
  let used = 0
  for (const key of Object.keys(limits) as (keyof ContextSize)[]) {
    const limit = limits[key]
    if (limit !== undefined && limit > 0) used = Math.max(used, size[key] / limit)
  }
  return used
}

/**
 * The limits to keep to once a step was refused as too long: every one of them
 * lowered alike. A step that was at the limits or over them halves them. One
 * refused while still under them, by a provider whose window is smaller than
 * was assumed, lowers them further: the unit that step was fullest in comes to
 * half of what the step held. Each unit is not halved by its own count: a step
 * refused for its characters would leave no room for its few messages, which
 * nothing can cut.
 */
export function halveLimits(limits: ContextLimits, refused: ContextSize): ContextLimits {
  const factor = Math.min(1, usedFraction(refused, limits)) / 2
  const halved: ContextLimits = {}
  for (const key of Object.keys(limits) as (keyof ContextSize)[]) {
    const limit = limits[key]
    if (limit !== undefined) halved[key] = Math.max(1, Math.floor(limit * factor))
  }
  return halved
}
