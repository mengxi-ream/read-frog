import type { ProviderConfig } from "@read-frog/providers"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { streamBackgroundText } from "@/utils/content-script/background-stream-client"
import { translateTextCore } from "@/utils/host/translate/translate-text"
import { DOCUMENT_PAGE_SOURCE } from "@/utils/page-source"
import { translateSelection, translateWithHostedTextStream } from "../dispatch"

vi.mock("@/utils/content-script/background-stream-client", () => ({
  streamBackgroundText: vi.fn<typeof streamBackgroundText>(),
}))
vi.mock("@/utils/host/translate/translate-text", () => ({
  translateTextCore: vi.fn<typeof translateTextCore>(),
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

describe("translateSelection on a Qwen-MT model", () => {
  it("asks for a plain translation instead of streaming a prompt", async () => {
    vi.mocked(streamBackgroundText).mockClear()
    vi.mocked(translateTextCore).mockResolvedValue("青蛙")
    const config: Extract<ProviderConfig, { provider: "alibaba" }> = {
      id: "qwen-mt",
      name: "Qwen-MT",
      provider: "alibaba",
      enabled: true,
      apiKey: "sk-test",
      model: { model: "qwen3.8-flash", isCustomModel: true, customModel: "qwen-mt-flash" },
    }
    const provider = { kind: "local" as const, config, id: config.id, name: config.name }

    const result = await translateSelection({
      preparedText: "frog",
      provider,
      translateRequest: {
        language: DEFAULT_CONFIG.language,
        enableAIContentAware: true,
        glossaryEnabled: false,
        customPromptsConfig: DEFAULT_CONFIG.pageTranslation.customPromptsConfig,
        provider,
      },
      registerAbortController: () => {},
    })

    expect(result).toEqual({ output: "青蛙", thinking: null })
    expect(streamBackgroundText).not.toHaveBeenCalled()
  })
})
