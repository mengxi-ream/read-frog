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

  it("reads the level picked for a model straight from the stored config", async () => {
    await fakeBrowser.storage.local.set({
      config: {
        builtInAi: {
          models: { "gpt-6.2-sol": { reasoning: "high" }, "gpt-6-luna": { reasoning: "max" } },
        },
      },
    })

    expect(await readHostedAiReasoningChoice("gpt-6.2-sol")).toBe("high")
    // A level this client does not know never reaches a request.
    expect(await readHostedAiReasoningChoice("gpt-6-luna")).toBeUndefined()
    expect(await readHostedAiReasoningChoice("claude-haiku-5-5")).toBeUndefined()
  })

  it("reads no level from a config stored before models could be chosen", async () => {
    await fakeBrowser.storage.local.set({ config: { pageTranslation: {} } })

    expect(await readHostedAiReasoningChoice("gpt-6-luna")).toBeUndefined()
  })
})
