// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toastManager } from "@/components/ui/base-ui/toast"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { NO_TRANSLATION_SENTINEL } from "@/utils/constants/prompt"
import { detectLanguage } from "@/utils/content/language"
import { Sha256Hex } from "@/utils/hash"
import { executeTranslate } from "@/utils/host/translate/execute-translate"
import {
  MIN_LENGTH_FOR_SKIP_LANGUAGE_DETECTION,
  validateTranslationConfigAndToast,
} from "@/utils/host/translate/translate-text"
import {
  translateTextForInput,
  translateTextForPage,
  translateTextForPageTitle,
} from "@/utils/host/translate/translate-variants"
import {
  beginPageTranslationSession,
  endPageTranslationSession,
} from "@/utils/host/translate/translation-session"
import { getTranslatePrompt } from "@/utils/prompts/translate"
import { HostedAiProviderUnavailableError } from "@/utils/providers/provider-ref"
import { isTranslationCancelledError } from "@/utils/request/cancellation"

// Mock dependencies
vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/host/translate/api/google", () => ({
  googleTranslate: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/host/translate/api/deepl", () => ({
  deeplTranslate: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/host/translate/api/deeplx", () => ({
  deeplxTranslate: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/prompts/translate", () => ({
  getTranslatePrompt: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/content/language", () => ({
  detectLanguage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/host/translate/webpage-context", () => ({
  getOrCreateWebPageContext: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/host/translate/webpage-summary", () => ({
  getOrGenerateWebPageSummary: vi.fn<(...args: any[]) => any>(),
}))

let mockSendMessage: any
let mockGoogleTranslate: any
let mockDeepLTranslate: any
let mockDeepLXTranslate: any
let mockGetConfigFromStorage: any
let mockGetTranslatePrompt: any
let mockGetOrCreateWebPageContext: any
let mockGetOrGenerateWebPageSummary: any
let mockDetectLanguage: any

describe("translate-text", () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    document.title = "Document Title"
    document.body.innerHTML = "<main>Body content</main>"
    mockSendMessage = vi.mocked((await import("@/utils/message")).sendMessage)
    mockGoogleTranslate = vi.mocked(
      (await import("@/utils/host/translate/api/google")).googleTranslate,
    )
    mockDeepLTranslate = vi.mocked(
      (await import("@/utils/host/translate/api/deepl")).deeplTranslate,
    )
    mockDeepLXTranslate = vi.mocked(
      (await import("@/utils/host/translate/api/deeplx")).deeplxTranslate,
    )
    mockGetConfigFromStorage = vi.mocked((await import("@/utils/config/storage")).getLocalConfig)
    mockGetTranslatePrompt = vi.mocked(
      (await import("@/utils/prompts/translate")).getTranslatePrompt,
    )
    mockGetOrCreateWebPageContext = vi.mocked(
      (await import("@/utils/host/translate/webpage-context")).getOrCreateWebPageContext,
    )
    mockGetOrGenerateWebPageSummary = vi.mocked(
      (await import("@/utils/host/translate/webpage-summary")).getOrGenerateWebPageSummary,
    )
    mockDetectLanguage = vi.mocked(detectLanguage)

    // Mock getOrCreateWebPageContext to return stable webpage metadata
    mockGetOrCreateWebPageContext.mockImplementation(() =>
      Promise.resolve({
        url: window.location.href,
        webTitle: document.title,
        webContent: document.body.textContent || "",
      }),
    )
    mockGetOrGenerateWebPageSummary.mockResolvedValue("Generated summary")

    // Mock getConfigFromStorage to return DEFAULT_CONFIG
    mockGetConfigFromStorage.mockResolvedValue(DEFAULT_CONFIG)

    // Mock getTranslatePrompt to return a simple prompt pair
    mockGetTranslatePrompt.mockResolvedValue({
      systemPrompt: "Translate to {{targetLang}}",
      prompt: "{{input}}",
    })
  })

  describe("translateTextForPage", () => {
    it("should send message with correct parameters", async () => {
      mockSendMessage.mockResolvedValue("translated text")

      const result = await translateTextForPage("test text")

      expect(result).toBe("translated text")
      const googleProvider = DEFAULT_CONFIG.providersConfig.find(
        (provider) => provider.id === DEFAULT_CONFIG.pageTranslation.providerId,
      )!
      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({
          text: "test text",
          langConfig: DEFAULT_CONFIG.language,
          providerRef: { kind: "local", config: googleProvider },
          scheduleAt: expect.any(Number),
          // Preserve the pre-system-provider local cache identity exactly.
          hash: Sha256Hex(
            "test text",
            JSON.stringify(googleProvider),
            DEFAULT_CONFIG.language.sourceCode,
            DEFAULT_CONFIG.language.targetCode,
            "textFormat:plain",
          ),
        }),
      )
      expect(mockGetOrCreateWebPageContext).not.toHaveBeenCalled()
      expect(mockGetOrGenerateWebPageSummary).not.toHaveBeenCalled()
    })

    it("forwards an explicit force-retranslation request without changing normal requests", async () => {
      mockSendMessage.mockResolvedValue("translated text")

      await translateTextForPage("hover text", "plain", {
        forceRetranslation: true,
      })
      await translateTextForPage("page text")

      const enqueueCalls = mockSendMessage.mock.calls.filter(
        ([type]: [string]) => type === "enqueueTranslateRequest",
      )
      expect(enqueueCalls).toHaveLength(2)
      expect(enqueueCalls[0][1]).toEqual(expect.objectContaining({ forceRetranslation: true }))
      expect(enqueueCalls[1][1].forceRetranslation).not.toBe(true)
    })

    it("maps a full no-translation sentinel response to an empty string", async () => {
      mockSendMessage.mockResolvedValue(NO_TRANSLATION_SENTINEL)

      const result = await translateTextForPage("test text")

      expect(result).toBe("")
      // One TRANSLATION request; the page also asks for the glossary snapshot.
      expect(
        mockSendMessage.mock.calls.filter(([type]: [string]) => type === "enqueueTranslateRequest"),
      ).toHaveLength(1)
    })

    it("returns a response containing the sentinel inside longer text verbatim", async () => {
      const mixed = `some translation ${NO_TRANSLATION_SENTINEL}`
      mockSendMessage.mockResolvedValue(mixed)

      const result = await translateTextForPage("test text")

      expect(result).toBe(mixed)
    })

    describe("tells the paragraph's diagnosis why the answer is empty", () => {
      function createDiagnosis() {
        return { translated: vi.fn<() => void>(), untranslated: vi.fn<(reason: string) => void>() }
      }

      it.each([
        ["the model says no translation is needed", NO_TRANSLATION_SENTINEL, "noTranslationNeeded"],
        ["the service answers with nothing", "", "emptyResult"],
      ])("when %s", async (_, response, reason) => {
        mockSendMessage.mockResolvedValue(response)
        const diagnosis = createDiagnosis()

        expect(await translateTextForPage("test text", "plain", { diagnosis })).toBe("")
        expect(diagnosis.untranslated).toHaveBeenCalledExactlyOnceWith(reason)
      })

      it("when the text is already in the target language", async () => {
        mockDetectLanguage.mockResolvedValueOnce(DEFAULT_CONFIG.language.targetCode)
        const diagnosis = createDiagnosis()

        await translateTextForPage(
          "这是一个已经使用目标语言写成的较长段落，用于触发翻译前目标语言检测并跳过请求，同时确保文本长度超过检测阈值。",
          "plain",
          { diagnosis },
        )
        expect(diagnosis.untranslated).toHaveBeenCalledExactlyOnceWith("targetLanguage")
      })

      it("and says nothing about a real translation", async () => {
        mockSendMessage.mockResolvedValue("translated text")
        const diagnosis = createDiagnosis()

        await translateTextForPage("test text", "plain", { diagnosis })
        expect(diagnosis.untranslated).not.toHaveBeenCalled()
      })
    })

    it("skips target-language text before sending a translation request by default", async () => {
      mockDetectLanguage.mockResolvedValueOnce(DEFAULT_CONFIG.language.targetCode)

      const targetLanguageText =
        "这是一个已经使用目标语言写成的较长段落，用于触发翻译前目标语言检测并跳过请求，同时确保文本长度超过检测阈值。"
      const result = await translateTextForPage(targetLanguageText)

      expect(result).toBe("")
      expect(mockDetectLanguage).toHaveBeenCalledWith(targetLanguageText, {
        enableLLM: false,
      })
      expect(mockSendMessage).not.toHaveBeenCalled()
    })

    it("sends the translation request when target-language precheck is disabled", async () => {
      const config = {
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          page: {
            ...DEFAULT_CONFIG.pageTranslation.page,
            enableTargetLanguageSkip: false,
          },
        },
      }
      mockGetConfigFromStorage.mockResolvedValue(config)
      mockSendMessage.mockResolvedValue("translated text")

      const targetLanguageText =
        "这是一个已经使用目标语言写成的较长段落，但关闭预检测后仍然应该发送翻译请求，同时确保文本长度超过检测阈值。"
      const result = await translateTextForPage(targetLanguageText)

      expect(result).toBe("translated text")
      expect(mockDetectLanguage).not.toHaveBeenCalled()
      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({
          text: targetLanguageText,
        }),
      )
    })

    it("keeps explicit skipLanguages behavior when target-language precheck is disabled", async () => {
      const config = {
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          page: {
            ...DEFAULT_CONFIG.pageTranslation.page,
            enableTargetLanguageSkip: false,
            skipLanguages: ["ja"],
          },
        },
      }
      mockGetConfigFromStorage.mockResolvedValue(config)
      mockDetectLanguage.mockResolvedValueOnce("ja")

      const japaneseText =
        "これは日本語で書かれた十分に長い段落で、明示的なスキップ言語の設定によって翻訳前にスキップされます。"
      const result = await translateTextForPage(japaneseText)

      expect(result).toBe("")
      expect(mockDetectLanguage).toHaveBeenCalledWith(japaneseText, {
        minLength: MIN_LENGTH_FOR_SKIP_LANGUAGE_DETECTION,
        enableLLM: false,
      })
      expect(mockSendMessage).not.toHaveBeenCalled()
    })

    // #1881: the session id is captured at pipeline ENTRY, but requests race
    // the awaits below (config, summary). If the user cancels mid-request the
    // request must NOT be dispatched — otherwise it lands unscoped (or after
    // the session's cancel drain) and becomes permanently uncancellable.
    describe("session cancellation gate", () => {
      afterEach(() => {
        endPageTranslationSession()
      })

      it("sends with the captured sessionId while the session stays active", async () => {
        mockSendMessage.mockResolvedValue("translated text")
        const sessionId = beginPageTranslationSession()

        await translateTextForPage("test text")

        expect(mockSendMessage).toHaveBeenCalledWith(
          "enqueueTranslateRequest",
          expect.objectContaining({ sessionId }),
        )
      })

      it("aborts without dispatching when the session ends mid-request", async () => {
        mockSendMessage.mockResolvedValue("translated text")
        beginPageTranslationSession()
        // getLocalConfig is awaited after the session id is captured; ending the
        // session here mimics a user cancel landing mid-request.
        mockGetConfigFromStorage.mockImplementation(async () => {
          endPageTranslationSession()
          return DEFAULT_CONFIG
        })

        let caught: unknown
        try {
          await translateTextForPage("test text")
        } catch (error) {
          caught = error
        }

        expect(isTranslationCancelledError(caught)).toBe(true)
        expect(mockSendMessage).not.toHaveBeenCalled()
      })

      it("aborts when a new session replaces the captured one mid-request", async () => {
        mockSendMessage.mockResolvedValue("translated text")
        beginPageTranslationSession()
        mockGetConfigFromStorage.mockImplementation(async () => {
          // restart(): old session ends, a new one begins.
          endPageTranslationSession()
          beginPageTranslationSession()
          return DEFAULT_CONFIG
        })

        let caught: unknown
        try {
          await translateTextForPage("test text")
        } catch (error) {
          caught = error
        }

        expect(isTranslationCancelledError(caught)).toBe(true)
        expect(mockSendMessage).not.toHaveBeenCalled()
      })

      it("does not gate input translation (no session id)", async () => {
        mockSendMessage.mockResolvedValue("translated text")
        beginPageTranslationSession()
        endPageTranslationSession()

        const result = await translateTextForInput("hello", "en", "zh-Hans")

        expect(result).toBe("translated text")
        expect(mockSendMessage).toHaveBeenCalled()
      })
    })
  })

  describe("translateTextForPageTitle", () => {
    it("should use the latest original title instead of document.title when building webpage context", async () => {
      const llmConfig = {
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          providerId: "openai-default",
          enableAIContentAware: false,
        },
      }

      mockGetConfigFromStorage.mockResolvedValue(llmConfig)
      mockSendMessage.mockImplementation(async (type: string) => {
        if (type === "enqueueTranslateRequest") {
          return "translated page title"
        }
        return undefined
      })
      document.title = "Translated Browser Title"

      const result = await translateTextForPageTitle("Source Title To Translate")

      expect(result).toBe("translated page title")
      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({
          text: "Source Title To Translate",
          webTitle: "Source Title To Translate",
          webContent: undefined,
        }),
      )
      expect(mockGetOrCreateWebPageContext).not.toHaveBeenCalled()
      expect(mockGetOrGenerateWebPageSummary).not.toHaveBeenCalled()
    })

    it("should include webpage content for AI-aware title translation", async () => {
      const llmConfig = {
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          providerId: "openai-default",
          enableAIContentAware: true,
        },
      }

      mockGetConfigFromStorage.mockResolvedValue(llmConfig)
      mockSendMessage.mockImplementation(async (type: string) => {
        if (type === "enqueueTranslateRequest") {
          return "translated page title"
        }
        return undefined
      })

      const result = await translateTextForPageTitle("Source Title To Translate")

      expect(result).toBe("translated page title")
      expect(mockGetOrCreateWebPageContext).toHaveBeenCalledTimes(1)
      expect(mockGetOrGenerateWebPageSummary).not.toHaveBeenCalled()
      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({
          text: "Source Title To Translate",
          webTitle: "Source Title To Translate",
          webContent: "Body content",
          webSummary: undefined,
        }),
      )
    })

    it("should forward document.title to regular page translations", async () => {
      const llmConfig = {
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          providerId: "openai-default",
          enableAIContentAware: false,
        },
      }

      mockGetConfigFromStorage.mockResolvedValue(llmConfig)
      mockSendMessage.mockImplementation(async (type: string) => {
        if (type === "enqueueTranslateRequest") {
          return "translated body text"
        }
        return undefined
      })
      document.title = "Translated Browser Title"

      const result = await translateTextForPage("Body text")

      expect(result).toBe("translated body text")
      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({
          text: "Body text",
          webTitle: "Translated Browser Title",
        }),
      )
    })
  })

  describe("a chosen provider that is gone or turned off", () => {
    // The config schema does not check references between parts: a provider
    // deleted or switched off (here, or on a synced device) is found where it
    // is used, which asks for a new choice.
    function withProvider(providerId: string, enabled = true) {
      return {
        ...DEFAULT_CONFIG,
        providersConfig: DEFAULT_CONFIG.providersConfig.map((provider) =>
          provider.id === providerId ? { ...provider, enabled } : provider,
        ),
        pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, providerId },
        inputTranslation: { ...DEFAULT_CONFIG.inputTranslation, providerId },
      }
    }

    it("stops page translation and asks for a new provider when it is gone", () => {
      const add = vi.spyOn(toastManager, "add")

      expect(validateTranslationConfigAndToast(withProvider("a-deleted-provider"))).toBe(false)
      expect(add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: "options.selectionToolbar.errors.providerUnavailable",
          description: "configReference.reselectProvider",
        }),
      )
    })

    it("stops page translation and asks for a new provider when it is turned off", () => {
      const add = vi.spyOn(toastManager, "add")

      expect(
        validateTranslationConfigAndToast(withProvider("google-translate-default", false)),
      ).toBe(false)
      expect(add).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "options.selectionToolbar.errors.providerDisabled",
          description: "configReference.reselectProvider",
        }),
      )
    })

    it("lets page translation start with a provider that is there and on", () => {
      expect(validateTranslationConfigAndToast(withProvider("google-translate-default"))).toBe(true)
    })

    it("does not send an input translation", async () => {
      mockGetConfigFromStorage.mockResolvedValue(withProvider("google-translate-default", false))

      await expect(translateTextForInput("hello", "en", "zh-Hans")).rejects.toThrow(
        "No input translation provider",
      )
      expect(mockSendMessage).not.toHaveBeenCalled()
    })
  })

  describe("translateTextForInput", () => {
    it("reports the resolved target used by the input request", async () => {
      mockSendMessage.mockResolvedValue("translated input")
      const onTargetLanguageResolved = vi.fn<(targetLanguage: string) => void>()

      await translateTextForInput("hello", "en", "zh-Hans", onTargetLanguageResolved)

      expect(onTargetLanguageResolved).toHaveBeenCalledOnce()
      expect(onTargetLanguageResolved).toHaveBeenCalledWith("zh-Hans")
    })

    it("skips webpage context loading for non-llm input translations", async () => {
      mockSendMessage.mockResolvedValue("translated input")

      const result = await translateTextForInput("hello", "en", "zh-Hans")

      expect(result).toBe("translated input")
      expect(mockGetOrCreateWebPageContext).not.toHaveBeenCalled()
      expect(mockGetOrGenerateWebPageSummary).not.toHaveBeenCalled()
      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({
          text: "hello",
          webTitle: undefined,
          webContent: undefined,
          webSummary: undefined,
        }),
      )
    })

    it("includes webpage summary for AI-aware llm input translations", async () => {
      const llmConfig = {
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          enableAIContentAware: true,
        },
        inputTranslation: {
          ...DEFAULT_CONFIG.inputTranslation,
          providerId: "openai-default",
        },
      }

      mockGetConfigFromStorage.mockResolvedValue(llmConfig)
      mockSendMessage.mockImplementation(async (type: string) => {
        if (type === "enqueueTranslateRequest") {
          return "translated input"
        }
        if (type === "getOrGenerateWebPageSummary") {
          return "Generated summary"
        }
        return undefined
      })

      const result = await translateTextForInput("hello", "en", "zh-Hans")

      expect(result).toBe("translated input")
      expect(mockGetOrGenerateWebPageSummary).toHaveBeenCalledTimes(1)
      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({
          text: "hello",
          webTitle: "Document Title",
          webContent: "Body content",
          webSummary: "Generated summary",
        }),
      )
    })

    it("degrades to no summary when the optional summary hits a hosted denial", async () => {
      mockGetConfigFromStorage.mockResolvedValue({
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          enableAIContentAware: true,
        },
        inputTranslation: {
          ...DEFAULT_CONFIG.inputTranslation,
          providerId: "openai-default",
        },
      })
      mockGetOrGenerateWebPageSummary.mockRejectedValue(
        new HostedAiProviderUnavailableError(
          {
            kind: "system",
            id: "read-frog-ai:gpt-6-luna",
            name: "GPT-6 Luna",
            model: "gpt-6-luna",
          },
          "Weekly credit used up",
        ),
      )
      mockSendMessage.mockResolvedValue("translated input")

      // Input translation has no page-translation session to reuse, so it always
      // resolves a ref inside this optional step. Aborting here would kill the
      // request before the translation — which resolves the same ref and is the
      // thing the user actually invoked — could surface the denial itself.
      const result = await translateTextForInput("hello", "en", "zh-Hans")

      expect(result).toBe("translated input")
      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({ webSummary: undefined }),
      )
    })
  })

  describe("hosted route mapping", () => {
    // Every entry point must name its own route: the route decides which
    // hosted quota gates and bills a system-provider run, and a copy-pasted
    // wrong route once made page translation gate on the input-translation
    // quota (and bypass the session's provider-ref snapshot).
    const llmAiAwareConfig = {
      ...DEFAULT_CONFIG,
      pageTranslation: {
        ...DEFAULT_CONFIG.pageTranslation,
        providerId: "openai-default",
        enableAIContentAware: true,
      },
      inputTranslation: {
        ...DEFAULT_CONFIG.inputTranslation,
        providerId: "openai-default",
      },
    }

    beforeEach(() => {
      mockGetConfigFromStorage.mockResolvedValue(llmAiAwareConfig)
      mockSendMessage.mockResolvedValue("translated")
    })

    it("bills page translation and its summary against pageTranslation", async () => {
      await translateTextForPage("Body text")

      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({ hostedFeature: "pageTranslation" }),
      )
      // (webPageContext, providerRef, enableAIContentAware, hostedFeature)
      expect(mockGetOrGenerateWebPageSummary.mock.calls[0]?.[3]).toBe("pageTranslation")
    })

    it("bills input translation and its summary against inputTranslation", async () => {
      await translateTextForInput("hello", "en", "zh-Hans")

      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({ hostedFeature: "inputTranslation" }),
      )
      expect(mockGetOrGenerateWebPageSummary.mock.calls[0]?.[3]).toBe("inputTranslation")
    })

    it("bills the page title against pageTranslation", async () => {
      await translateTextForPageTitle("Source Title")

      expect(mockSendMessage).toHaveBeenCalledWith(
        "enqueueTranslateRequest",
        expect.objectContaining({ hostedFeature: "pageTranslation" }),
      )
    })
  })

  describe("executeTranslate", () => {
    const langConfig = {
      sourceCode: "en" as const,
      targetCode: "zh-Hans" as const,
      detectedCode: "en" as const,
      level: "intermediate" as const,
    }

    const providerConfig = {
      id: "google-default",
      enabled: true,
      name: "Google Translate",
      provider: "google-translate" as const,
    }

    it("should return empty string for empty/whitespace input", async () => {
      expect(await executeTranslate("", langConfig, providerConfig, getTranslatePrompt)).toBe("")
      expect(await executeTranslate(" ", langConfig, providerConfig, getTranslatePrompt)).toBe("")
      expect(await executeTranslate("\n", langConfig, providerConfig, getTranslatePrompt)).toBe("")
      expect(await executeTranslate(" \n ", langConfig, providerConfig, getTranslatePrompt)).toBe(
        "",
      )
      expect(await executeTranslate(" \n \t", langConfig, providerConfig, getTranslatePrompt)).toBe(
        "",
      )
    })

    it("should handle zero-width spaces correctly", async () => {
      // Only zero-width spaces should return empty
      expect(
        await executeTranslate("\u200B\u200B", langConfig, providerConfig, getTranslatePrompt),
      ).toBe("")

      // Mixed invisible + whitespace should return empty
      expect(
        await executeTranslate("\u200B \u200B", langConfig, providerConfig, getTranslatePrompt),
      ).toBe("")

      // Should translate valid content after removing zero-width spaces
      mockGoogleTranslate.mockResolvedValue("你好")
      const result = await executeTranslate(
        "\u200B hello \u200B",
        langConfig,
        providerConfig,
        getTranslatePrompt,
      )
      expect(result).toBe("你好")
      // Shared translation core should send minimally prepared text to the provider
      expect(mockGoogleTranslate).toHaveBeenCalledWith("hello", "en", "zh", {
        textFormat: undefined,
        preserveLineBreaks: undefined,
        signal: undefined,
      })
    })

    it("should trim translation result", async () => {
      mockGoogleTranslate.mockResolvedValue("  测试结果  ")

      const result = await executeTranslate(
        "test input",
        langConfig,
        providerConfig,
        getTranslatePrompt,
      )

      expect(result).toBe("测试结果")
    })

    it("should decode Google translateHtml entities", async () => {
      const googleProviderConfig = {
        id: "google-translate-default",
        enabled: true,
        name: "Google Translate",
        provider: "google-translate" as const,
      }
      mockGoogleTranslate.mockResolvedValue(
        " L&#39;Iran chiama &quot;Dichiarazione&quot; AT&amp;T &lt;span&gt; ",
      )

      const result = await executeTranslate(
        "test input",
        langConfig,
        googleProviderConfig,
        getTranslatePrompt,
      )

      expect(result).toBe('L\'Iran chiama "Dichiarazione" AT&T <span>')
      expect(mockGoogleTranslate).toHaveBeenCalledWith("test input", "en", "zh", {
        textFormat: undefined,
      })
    })

    it("forwards html text format to DeepL", async () => {
      const deeplProviderConfig = {
        id: "deepl-default",
        enabled: true,
        name: "DeepL",
        provider: "deepl" as const,
        apiKey: "test-key",
      }
      const html = '<p class="message">Hello</p>'
      mockDeepLTranslate.mockResolvedValue("<p>你好</p>")

      await executeTranslate(html, langConfig, deeplProviderConfig, getTranslatePrompt, {
        textFormat: "html",
      })

      expect(mockDeepLTranslate).toHaveBeenCalledWith(html, "en", "zh-Hans", deeplProviderConfig, {
        textFormat: "html",
      })
    })

    it("forwards html text format to DeepLX", async () => {
      const deeplxProviderConfig = {
        id: "deeplx-default",
        enabled: true,
        name: "DeepLX",
        provider: "deeplx" as const,
        apiKey: "test-key",
        baseURL: "https://api.deeplx.org/{{apiKey}}/translate",
      }
      const html = '<p class="message">Hello</p>'
      mockDeepLXTranslate.mockResolvedValue("<p>你好</p>")

      await executeTranslate(html, langConfig, deeplxProviderConfig, getTranslatePrompt, {
        textFormat: "html",
      })

      expect(mockDeepLXTranslate).toHaveBeenCalledWith(
        html,
        "en",
        "zh-Hans",
        deeplxProviderConfig,
        {
          textFormat: "html",
        },
      )
    })
  })
})
