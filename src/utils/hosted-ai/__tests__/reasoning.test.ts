import { sanitizeHostedAiModels } from "@read-frog/providers"
import { describe, expect, it } from "vitest"
import {
  getDefaultHostedAiReasoning,
  getHostedAiReasoningChoice,
  getHostedAiReasoningForUse,
  getRequestedHostedAiReasoningForUse,
} from "../reasoning"
import { testHostedAiModels } from "./test-models"

const models = sanitizeHostedAiModels(testHostedAiModels())!
const model = (id: string) => models.find((candidate) => candidate.id === id)!
const haiku = model("claude-haiku-5-5")
const sol = model("gpt-6.2-sol")

describe("reasoning level per use of a Built-in AI model", () => {
  it("starts Chat at low and every other use at the model's lowest level", () => {
    expect(getDefaultHostedAiReasoning(haiku, "chat")).toBe("low")
    expect(getDefaultHostedAiReasoning(haiku, "pageTranslation")).toBe("none")
    expect(getDefaultHostedAiReasoning(haiku, "action-1")).toBe("none")
    // Sol cannot stop reasoning: its lowest level is low.
    expect(getDefaultHostedAiReasoning(sol, "videoSubtitles")).toBe("low")
  })

  it("starts Chat at the lowest level on a model without low", () => {
    const noLow = sanitizeHostedAiModels(
      testHostedAiModels({
        "claude-haiku-5-5": { reasoning: { levels: ["medium", "high"], default: "high" } },
      }),
    )!.find((candidate) => candidate.id === "claude-haiku-5-5")!

    expect(getDefaultHostedAiReasoning(noLow, "chat")).toBe("medium")
  })

  it("runs a use at the level picked for it when the model takes it, else at its default", () => {
    expect(getHostedAiReasoningForUse(haiku, "chat", "high")).toBe("high")
    expect(getHostedAiReasoningForUse(haiku, "chat", "xhigh")).toBe("low")
    expect(getHostedAiReasoningForUse(sol, "pageTranslation", "none")).toBe("low")
    expect(getHostedAiReasoningForUse(haiku, "pageTranslation", undefined)).toBe("none")
  })

  it("asks for no level for language detection, and for an unknown model the pick, or in Chat low", () => {
    expect(getRequestedHostedAiReasoningForUse(haiku, "languageDetection", "high")).toBeUndefined()
    expect(getRequestedHostedAiReasoningForUse(haiku, "chat", undefined)).toBe("low")
    expect(getRequestedHostedAiReasoningForUse(undefined, "chat", "high")).toBe("high")
    // The list is not there yet for the first question after installing.
    expect(getRequestedHostedAiReasoningForUse(undefined, "chat", undefined)).toBe("low")
    expect(getRequestedHostedAiReasoningForUse(undefined, "chat", "max")).toBe("low")
    expect(getRequestedHostedAiReasoningForUse(undefined, "pageTranslation", "max")).toBeUndefined()
  })

  it("reads the pick for one use of one model from the config", () => {
    const builtInAi = {
      models: { "gpt-6.2-sol": { reasoning: { chat: "high" } }, "gpt-6-luna": {} },
    }

    expect(getHostedAiReasoningChoice(builtInAi, "gpt-6.2-sol", "chat")).toBe("high")
    expect(getHostedAiReasoningChoice(builtInAi, "gpt-6.2-sol", "pageTranslation")).toBeUndefined()
    expect(getHostedAiReasoningChoice(builtInAi, "gpt-6-luna", "chat")).toBeUndefined()
    expect(getHostedAiReasoningChoice(builtInAi, "claude-haiku-5-5", "chat")).toBeUndefined()
    expect(getHostedAiReasoningChoice(builtInAi, "gpt-6.2-sol", "constructor")).toBeUndefined()
    expect(getHostedAiReasoningChoice(builtInAi, "toString", "chat")).toBeUndefined()
  })

  it("is the one picked for the model this one replaced, until it has its own", () => {
    const builtInAi = {
      models: {
        "claude-sonnet-5-5": { reasoning: { chat: "high", pageTranslation: "medium" } },
        "claude-sonnet-5-6": { reasoning: { chat: "low" } },
      },
    }

    expect(getHostedAiReasoningChoice(builtInAi, "claude-sonnet-5-6", "chat")).toBe("low")
    expect(getHostedAiReasoningChoice(builtInAi, "claude-sonnet-5-6", "pageTranslation")).toBe(
      "medium",
    )
    expect(
      getHostedAiReasoningChoice(builtInAi, "claude-sonnet-5-6", "videoSubtitles"),
    ).toBeUndefined()
  })
})
