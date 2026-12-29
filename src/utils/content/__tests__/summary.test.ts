import type { BackgroundGenerateTextPayload } from "@/types/background-generate-text"
import { describe, expect, it, vi } from "vitest"
import { generateArticleSummary } from "../summary"

const SYSTEM_REF = {
  kind: "system" as const,
  providerId: "read-frog-ai:gpt-6-luna" as const,
  model: "gpt-6-luna",
  modelTier: "normal" as const,
  modelRevision: "r1",
  reasoning: null,
}

describe("generateArticleSummary diagnostics", () => {
  it("describes a Built-in AI summary as the feature's summary task", async () => {
    const generate = vi.fn<(payload: BackgroundGenerateTextPayload) => Promise<string>>(
      async () => "A summary.",
    )

    await generateArticleSummary(
      "Frogs",
      "Frogs are amphibians.",
      { providerRef: SYSTEM_REF, hostedFeature: "selectionTranslation" },
      { generate },
    )

    expect(generate.mock.calls[0]![0].builtInAiDiagnostics).toEqual({
      contextChars: "Frogs".length,
      contentChars: "Frogs are amphibians.".length,
      meta: { v: 1, task: "summary" },
    })
  })

  it("sends none for a request routed to no Built-in AI feature", async () => {
    const generate = vi.fn<(payload: BackgroundGenerateTextPayload) => Promise<string>>(
      async () => "A summary.",
    )

    await generateArticleSummary(
      "Frogs",
      "Frogs are amphibians.",
      { providerRef: { kind: "local", config: { id: "openai-default" } as never } },
      { generate },
    )

    expect(generate.mock.calls[0]![0]).not.toHaveProperty("builtInAiDiagnostics")
  })
})
