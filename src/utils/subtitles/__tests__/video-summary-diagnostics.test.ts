import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { streamBackgroundText } from "@/utils/content-script/background-stream-client"
import { requestVideoSummary } from "../video-summary"

vi.mock("@/utils/content-script/background-stream-client", () => ({
  streamBackgroundText: vi.fn<typeof streamBackgroundText>(),
}))
vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(async () => null),
}))
// Resolving a Built-in AI model asks the server for its status; the request
// only needs the resolved ref.
vi.mock("../processor/translator", () => ({
  resolveSubtitlesProvider: vi.fn<(...args: any[]) => any>(),
  resolveSubtitlesProviderRef: vi.fn<(...args: any[]) => any>(async () => ({
    kind: "system",
    providerId: "read-frog-ai:gpt-6-luna",
    model: "gpt-6-luna",
    modelTier: "normal",
    modelRevision: "r1",
    reasoning: null,
  })),
}))

describe("video summary diagnostics", () => {
  beforeEach(() => {
    vi.mocked(streamBackgroundText).mockResolvedValue({
      output: "Summary",
      thinking: { status: "complete", text: "" },
    })
  })

  it("describes a Built-in AI video summary by its transcript", async () => {
    await requestVideoSummary([{ text: "Frogs croak.", start: 0, end: 1000 }], DEFAULT_CONFIG)

    expect(streamBackgroundText).toHaveBeenCalledWith(
      expect.objectContaining({
        hostedFeature: "videoSubtitles",
        builtInAiDiagnostics: {
          contextChars: 0,
          contentChars: "Frogs croak.".length,
          meta: { v: 1, task: "summary" },
        },
      }),
      expect.any(Object),
    )
  })
})
