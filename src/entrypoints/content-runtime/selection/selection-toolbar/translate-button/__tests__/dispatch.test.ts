import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { streamBackgroundText } from "@/utils/content-script/background-stream-client"
import { DOCUMENT_PAGE_SOURCE } from "@/utils/page-source"
import { translateWithHostedTextStream } from "../dispatch"

vi.mock("@/utils/content-script/background-stream-client", () => ({
  streamBackgroundText: vi.fn<typeof streamBackgroundText>(),
}))
vi.mock("@/utils/host/translate/webpage-context", () => ({
  getOrCreateWebPageContext: vi.fn<(...args: any[]) => any>(async () => ({
    url: "https://example.com/frogs",
    webTitle: "Frogs",
    webDescription: "",
    webContent: "Frogs are amphibians.",
  })),
}))
vi.mock("@/utils/host/translate/webpage-summary", () => ({
  getOrGenerateWebPageSummary: vi.fn<(...args: any[]) => any>(async () => "A summary."),
}))
vi.mock("@/utils/glossary/active-matcher", () => ({
  resolveGlossaryTermsFromCache: vi.fn<(...args: any[]) => any>(() => []),
}))
vi.mock("@/utils/glossary/analytics", () => ({
  trackGlossaryUsed: vi.fn<(...args: any[]) => any>(),
}))
vi.mock("@/utils/providers/provider-ref", () => ({
  checkProviderAvailability: vi.fn<(...args: any[]) => any>(async () => ({
    available: true,
    providerRef: {},
  })),
}))

const PROVIDER = {
  kind: "system" as const,
  id: "read-frog-ai:gpt-6-luna" as const,
  name: "GPT-6 Luna",
  model: "gpt-6-luna",
}

describe("translateWithHostedTextStream diagnostics", () => {
  beforeEach(() => {
    vi.mocked(streamBackgroundText).mockResolvedValue({
      output: "grenouille",
      thinking: { status: "complete", text: "" },
    })
  })

  it("counts the page's title, its summary and the selection's passage as context", async () => {
    const passage = "The frog sat on a lily pad."

    await translateWithHostedTextStream({
      preparedText: "frog",
      provider: PROVIDER,
      translateRequest: {
        language: DEFAULT_CONFIG.language,
        enableAIContentAware: true,
        glossaryEnabled: false,
        customPromptsConfig: DEFAULT_CONFIG.pageTranslation.customPromptsConfig,
        provider: PROVIDER,
      },
      selectionContext: { passage },
      page: DOCUMENT_PAGE_SOURCE,
      onChunk: () => {},
      registerAbortController: () => {},
    })

    expect(streamBackgroundText).toHaveBeenCalledWith(
      expect.objectContaining({
        hostedFeature: "selectionTranslation",
        builtInAiDiagnostics: {
          contextChars: "Frogs".length + "A summary.".length + passage.length,
          contentChars: "frog".length,
          meta: {
            v: 1,
            task: "translate",
            smartContext: true,
            customPrompt: false,
            glossaryTerms: 0,
            selectionContext: true,
          },
        },
      }),
      expect.any(Object),
    )
  })
})
