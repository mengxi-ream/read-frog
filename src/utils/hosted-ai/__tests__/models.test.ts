import { sanitizeHostedAiModels } from "@read-frog/providers"
import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  readHostedAiReasoningChoice,
  readStoredHostedAiModels,
  storeHostedAiModels,
} from "../models"
import { testHostedAiModels } from "./test-models"

const [, luna, , sol] = sanitizeHostedAiModels(testHostedAiModels())!

describe("stored model list and reasoning choice", () => {
  beforeEach(() => {
    fakeBrowser.reset()
  })

  it("keeps the last list across reads, and skips writing one that did not change", async () => {
    expect(await readStoredHostedAiModels()).toBeNull()

    await storeHostedAiModels([luna!, sol!])
    expect(await readStoredHostedAiModels()).toEqual([luna, sol])

    const before = await fakeBrowser.storage.local.get("hostedAiModels")
    await storeHostedAiModels([luna!, sol!])
    const after = await fakeBrowser.storage.local.get("hostedAiModels")
    expect(after).toEqual(before)
  })

  it("reads the level picked for one use of a model straight from the stored config", async () => {
    await fakeBrowser.storage.local.set({
      config: {
        builtInAi: {
          models: {
            "gpt-6.2-sol": { reasoning: { chat: "high", "action-1": "medium" } },
            "gpt-6-luna": { reasoning: { chat: "max" } },
          },
        },
      },
    })

    expect(await readHostedAiReasoningChoice("gpt-6.2-sol", "chat")).toBe("high")
    expect(await readHostedAiReasoningChoice("gpt-6.2-sol", "action-1")).toBe("medium")
    // Another use of the same model has its own level, none picked here.
    expect(await readHostedAiReasoningChoice("gpt-6.2-sol", "pageTranslation")).toBeUndefined()
    // A level this client does not know never reaches a request.
    expect(await readHostedAiReasoningChoice("gpt-6-luna", "chat")).toBeUndefined()
    expect(await readHostedAiReasoningChoice("claude-haiku-5-5", "chat")).toBeUndefined()
    // Nothing from the object's prototype passes for a pick.
    expect(await readHostedAiReasoningChoice("gpt-6.2-sol", "toString")).toBeUndefined()
  })

  it("reads the level picked for the model this one replaced, until it has its own", async () => {
    await fakeBrowser.storage.local.set({
      config: {
        builtInAi: {
          models: {
            "claude-sonnet-5-5": { reasoning: { chat: "high", pageTranslation: "medium" } },
            "claude-sonnet-5-6": { reasoning: { chat: "low" } },
          },
        },
      },
    })

    expect(await readHostedAiReasoningChoice("claude-sonnet-5-6", "chat")).toBe("low")
    expect(await readHostedAiReasoningChoice("claude-sonnet-5-6", "pageTranslation")).toBe("medium")
    expect(await readHostedAiReasoningChoice("claude-sonnet-5-6", "videoSubtitles")).toBeUndefined()
    expect(await readHostedAiReasoningChoice("claude-sonnet-5-5", "chat")).toBe("high")
  })

  it("reads no level from the old form, one level for the whole model", async () => {
    // What a UI context could meet before the background migrated the config.
    await fakeBrowser.storage.local.set({
      config: { builtInAi: { models: { "gpt-6.2-sol": { reasoning: "high" } } } },
    })

    expect(await readHostedAiReasoningChoice("gpt-6.2-sol", "chat")).toBeUndefined()
  })

  it("reads no level from a config stored before models could be chosen", async () => {
    await fakeBrowser.storage.local.set({ config: { pageTranslation: {} } })

    expect(await readHostedAiReasoningChoice("gpt-6-luna", "chat")).toBeUndefined()
  })
})
