// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TranslationCard } from "@/entrypoints/translation-hub/components/translation-card"

const {
  anchoredToastAddMock,
  clipboardWriteMock,
  languageAtom,
  glossaryAtom,
  providersAtom,
  requestAtom,
  selectedProviderIdsAtom,
  streamBackgroundTextMock,
  executeTranslateMock,
  ttsAtom,
  ttsPlayMock,
  ttsStopMock,
  providerRefState,
  mutationFnState,
} = vi.hoisted(() => ({
  anchoredToastAddMock: vi.fn<(options: unknown) => void>(),
  clipboardWriteMock: vi.fn<(text: string) => void>(),
  languageAtom: {},
  glossaryAtom: {},
  providersAtom: {},
  requestAtom: {},
  selectedProviderIdsAtom: {},
  streamBackgroundTextMock: vi.fn<(...args: unknown[]) => Promise<{ output: string }>>(),
  executeTranslateMock: vi.fn<(...args: unknown[]) => Promise<string>>(),
  ttsAtom: {},
  ttsPlayMock:
    vi.fn<(text: string, config: object, options?: { forcedVoice?: string }) => Promise<void>>(),
  ttsStopMock: vi.fn<() => void>(),
  providerRefState: { kind: "local" },
  mutationFnState: { current: null as null | ((request: unknown) => Promise<string | undefined>) },
}))

const ttsState = vi.hoisted(() => ({ isFetching: false, isPlaying: false }))
const ttsConfig = vi.hoisted(() => ({ defaultVoice: "en-US-AriaNeural" }))

interface UseMutationMockShape {
  data: string | undefined
  variables?: { targetLanguage: string }
  isError: boolean
  isPending: boolean
  mutate: (request: unknown) => void
  error: Error | undefined
}

const useMutationMock = vi.hoisted(() => {
  const initial: UseMutationMockShape = {
    data: "Translated text",
    isError: false,
    isPending: false,
    mutate: vi.fn<(request: unknown) => void>(),
    error: undefined,
  }
  return { current: initial }
})

vi.mock("@tanstack/react-query", () => ({
  useMutation: (options: { mutationFn: (request: unknown) => Promise<string | undefined> }) => {
    mutationFnState.current = options.mutationFn
    return useMutationMock.current
  },
}))

vi.mock("jotai", () => ({
  useAtom: () => [["provider-1"], vi.fn<(value: unknown) => void>()],
  useAtomValue: (atom: object) => {
    if (atom === requestAtom) return null
    if (atom === languageAtom) return { level: "intermediate" }
    if (atom === glossaryAtom) return { enabled: false }
    if (atom === ttsAtom) return ttsConfig
    if (atom === providersAtom) return []
    return undefined
  },
  useSetAtom: () => vi.fn<(value: unknown) => void>(),
}))

vi.mock("@/components/provider-icon", () => ({
  default: () => <span>Provider icon</span>,
}))

vi.mock("@/components/providers/theme-provider", () => ({
  useTheme: () => ({ theme: "light" }),
}))

vi.mock("@/components/ui/base-ui/toast", () => ({
  anchoredToastManager: { add: anchoredToastAddMock },
}))

vi.mock("@/hooks/use-text-to-speech", () => ({
  useTextToSpeech: () => ({
    play: ttsPlayMock,
    stop: ttsStopMock,
    ...ttsState,
  }),
}))

vi.mock("@/utils/atoms/config", () => ({
  configFieldsAtomMap: {
    language: languageAtom,
    glossary: glossaryAtom,
    tts: ttsAtom,
    providersConfig: providersAtom,
  },
}))

describe("TranslationCard speech", () => {
  beforeEach(() => {
    ttsPlayMock.mockReset().mockResolvedValue(undefined)
    ttsStopMock.mockReset()
    ttsState.isFetching = false
    ttsState.isPlaying = false
    useMutationMock.current = {
      data: "Translated text",
      variables: { targetLanguage: "pt-PT" },
      isError: false,
      isPending: false,
      mutate: vi.fn<(request: unknown) => void>(),
      error: undefined,
    }
  })

  it("plays the card's translation in the language it was translated into", () => {
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "translationHub.speakTranslation" }))

    expect(ttsPlayMock).toHaveBeenCalledWith("Translated text", ttsConfig, {
      language: { language: "pt-PT", source: "context" },
    })
  })

  it("stops speech while audio is loading or playing", () => {
    ttsState.isFetching = true
    const { rerender } = render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "speak.fetchingAudio" }))
    ttsState.isFetching = false
    ttsState.isPlaying = true
    rerender(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "action.playing" }))

    expect(ttsStopMock).toHaveBeenCalledTimes(2)
    expect(ttsPlayMock).not.toHaveBeenCalled()
  })

  it("hides speech until a translation succeeds", () => {
    useMutationMock.current.data = undefined
    const { rerender } = render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    expect(screen.queryByRole("button", { name: "translationHub.speakTranslation" })).toBeNull()

    useMutationMock.current.data = "Translated text"
    useMutationMock.current.isPending = true
    rerender(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    expect(screen.queryByRole("button", { name: "translationHub.speakTranslation" })).toBeNull()
  })
})

vi.mock("@/utils/config/helpers", () => ({
  getProviderConfigById: () => ({ id: "provider-1", name: "OpenAI", provider: "openai" }),
}))

// Names a Built-in AI model; the ref above already carries the name.
vi.mock("@/components/llm-providers/use-built-in-ai-models", () => ({
  useBuiltInAiModels: () => ({ models: null, isLive: false }),
}))

vi.mock("@/utils/providers/provider-registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/providers/provider-registry")>()),
  BUILT_IN_AI_PROVIDER_LOGO: "built-in-logo",
  resolveProviderRefForCapability: () =>
    providerRefState.kind === "system"
      ? { kind: "system", id: "read-frog-ai:gpt-6-luna", name: "GPT-6 Luna", model: "gpt-6-luna" }
      : providerRefState.kind === "google"
        ? {
            kind: "local",
            id: "google-translate-default",
            name: "Google Translate",
            config: {
              id: "google-translate-default",
              name: "Google Translate",
              provider: "google-translate",
            },
          }
        : {
            kind: "local",
            id: "provider-1",
            name: "OpenAI",
            config: { id: "provider-1", name: "OpenAI", provider: "openai" },
          },
}))

vi.mock("@/utils/content-script/background-stream-client", () => ({
  streamBackgroundText: streamBackgroundTextMock,
}))

vi.mock("@/utils/host/translate/execute-translate", () => ({
  executeTranslate: executeTranslateMock,
}))

vi.mock("@/utils/glossary/active-matcher", () => ({
  resolveGlossaryTerms: async () => ({ terms: [], revision: 0 }),
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
}))

vi.mock("@/entrypoints/translation-hub/atoms", () => ({
  selectedProviderIdsAtom,
  translateRequestAtom: requestAtom,
  translationCardExpandedStateAtom: {},
}))

describe("TranslationCard copy feedback", () => {
  beforeEach(() => {
    providerRefState.kind = "local"
    anchoredToastAddMock.mockReset()
    clipboardWriteMock.mockReset()
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: clipboardWriteMock },
    })
    useMutationMock.current = {
      data: "Translated text",
      isError: false,
      isPending: false,
      mutate: vi.fn<(request: unknown) => void>(),
      error: undefined,
    }
  })

  it("anchors provider-specific copy feedback to the copy button", () => {
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    const copyButton = screen.getByTitle("translationHub.copyTranslation")
    fireEvent.click(copyButton)

    expect(clipboardWriteMock).toHaveBeenCalledWith("Translated text")
    expect(anchoredToastAddMock).toHaveBeenCalledWith({
      data: { tooltipStyle: true },
      id: "translation-copy-provider-1",
      positionerProps: { anchor: copyButton, sideOffset: 6 },
      title: "translationHub.copiedToClipboard",
    })
  })
})

describe("TranslationCard built-in translation", () => {
  beforeEach(() => {
    streamBackgroundTextMock.mockReset()
  })

  it("calls hosted page translation directly without the translation queue", async () => {
    providerRefState.kind = "system"
    streamBackgroundTextMock.mockResolvedValueOnce({ output: "Translated by built-in AI" })
    render(
      <TranslationCard
        providerId="read-frog-ai:gpt-6-luna"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    const result = await mutationFnState.current!({
      inputText: "Hello",
      sourceLanguage: "eng",
      targetLanguage: "cmn",
      timestamp: 1,
      promptConfig: { promptId: "default", patterns: [] },
    })

    expect(result).toBe("Translated by built-in AI")
    expect(streamBackgroundTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        providerKind: "system",
        providerId: "read-frog-ai:gpt-6-luna",
        hostedFeature: "pageTranslation",
        requestId: expect.any(String),
        instructions: expect.arrayContaining([expect.any(String)]),
        prompt: expect.any(String),
      }),
      { signal: expect.any(AbortSignal) },
    )
    // No cache keeps a Hub result, so the background picks the level when it
    // sends the request: the Hub's own use, which has no control and runs at
    // its default, the model's lowest level, never a page translation level
    // picked on the model.
    expect(streamBackgroundTextMock.mock.calls[0]![0]).not.toHaveProperty("builtInAiReasoning")
    expect(streamBackgroundTextMock.mock.calls[0]![0]).toMatchObject({
      builtInAiReasoningUse: "translationHub",
    })
    // The Hub has no page to give: only the typed text is counted, as one segment.
    expect(streamBackgroundTextMock.mock.calls[0]![0]).toMatchObject({
      builtInAiDiagnostics: {
        contextChars: 0,
        contentChars: "Hello".length,
        meta: {
          v: 1,
          task: "translate",
          segments: 1,
          smartContext: false,
          customPrompt: false,
          glossaryTerms: 0,
        },
      },
    })
  })

  it("uses the Hub prompt snapshot and a fresh hosted request ID each time", async () => {
    providerRefState.kind = "system"
    streamBackgroundTextMock.mockResolvedValue({ output: " result " })
    render(
      <TranslationCard
        providerId="read-frog-ai:gpt-6-luna"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )
    const request = {
      inputText: "Hello",
      sourceLanguage: "eng",
      targetLanguage: "cmn",
      timestamp: 1,
      promptConfig: {
        promptId: "hub-custom",
        patterns: [
          {
            id: "hub-custom",
            name: "Hub custom",
            systemPrompt: "Hub system",
            prompt: "Hub prompt",
          },
        ],
      },
    }

    expect(await mutationFnState.current!(request)).toBe("result")
    expect(await mutationFnState.current!({ ...request, timestamp: 2 })).toBe("result")

    const first = streamBackgroundTextMock.mock.calls[0] as unknown as [
      { requestId: string; instructions: readonly string[]; prompt: string },
      { signal: AbortSignal },
    ]
    const second = streamBackgroundTextMock.mock.calls[1] as unknown as [
      { requestId: string },
      { signal: AbortSignal },
    ]
    expect(first[0]).toMatchObject({ instructions: ["Hub system"], prompt: "Hub prompt" })
    expect(first[0].requestId).not.toBe(second[0].requestId)
    expect(first[1].signal.aborted).toBe(true)
    expect(second[1].signal.aborted).toBe(false)
  })

  it("passes the independent Hub prompt to local LLMs", async () => {
    providerRefState.kind = "local"
    executeTranslateMock.mockResolvedValueOnce("Local result")
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    await mutationFnState.current!({
      inputText: "Hello",
      sourceLanguage: "eng",
      targetLanguage: "cmn",
      timestamp: 1,
      promptConfig: {
        promptId: "hub-custom",
        patterns: [
          {
            id: "hub-custom",
            name: "Hub custom",
            systemPrompt: "Hub system",
            prompt: "Hub prompt",
          },
        ],
      },
    })

    const resolver = executeTranslateMock.mock.calls[0]?.[3] as (
      language: string,
      input: string,
    ) => Promise<{ systemPrompt: string; prompt: string }>
    await expect(resolver("Chinese", "Hello")).resolves.toMatchObject({
      systemPrompt: "Hub system",
      prompt: "Hub prompt",
    })
  })
})

describe("TranslationCard translate providers", () => {
  beforeEach(() => {
    executeTranslateMock.mockReset()
  })

  // Google's transport collapses unprotected newlines, which ran typed
  // paragraphs together and let its zh-TW model cut them short (#2466).
  it("keeps the line breaks of typed text", async () => {
    providerRefState.kind = "google"
    executeTranslateMock.mockResolvedValueOnce("第一段。\n\n第二段。")
    render(
      <TranslationCard
        providerId="google-translate-default"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    const result = await mutationFnState.current!({
      inputText: "First paragraph.\n\nSecond paragraph.",
      sourceLanguage: "eng",
      targetLanguage: "cmn-Hant",
      timestamp: 1,
      promptConfig: { promptId: "default", patterns: [] },
    })

    expect(result).toBe("第一段。\n\n第二段。")
    expect(executeTranslateMock).toHaveBeenCalledWith(
      "First paragraph.\n\nSecond paragraph.",
      expect.objectContaining({ sourceCode: "eng", targetCode: "cmn-Hant" }),
      expect.objectContaining({ provider: "google-translate" }),
      expect.any(Function),
      expect.objectContaining({ preserveLineBreaks: true }),
    )
  })
})

describe("TranslationCard error display", () => {
  beforeEach(() => {
    providerRefState.kind = "local"
    useMutationMock.current = {
      data: undefined,
      isError: true,
      isPending: false,
      mutate: vi.fn<(request: unknown) => void>(),
      error: new Error(
        "upstream_429_rate_limit_exceeded_for_provider_openai_completions_with_a_very_long_unbroken_token_stream_that_overflows_the_card_boundary",
      ),
    }
  })

  it("renders long unbroken error messages with overflow-wrap so they stay inside the card", () => {
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    const errorParagraph = screen.getByText(
      "upstream_429_rate_limit_exceeded_for_provider_openai_completions_with_a_very_long_unbroken_token_stream_that_overflows_the_card_boundary",
    )
    // break-words forces long unbreakable runs to wrap instead of overflowing
    expect(errorParagraph.className).toContain("break-words")
    // whitespace-pre-wrap preserves newlines in multi-line provider errors
    expect(errorParagraph.className).toContain("whitespace-pre-wrap")
    // A provider's error has no Built-in AI request id.
    expect(screen.queryByText("hostedAi.requestId.label")).not.toBeInTheDocument()
  })

  it("shows a failed Built-in AI call's request id under its message", () => {
    const requestId = "123e4567-e89b-42d3-a456-426614174000"
    useMutationMock.current = {
      ...useMutationMock.current,
      error: Object.assign(new Error("Internal server error"), { builtInAiRequestId: requestId }),
    }

    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    expect(screen.getByText("Internal server error")).toBeInTheDocument()
    expect(screen.getByText(requestId)).toBeInTheDocument()
  })
})

describe("TranslationCard when Built-in AI refuses", () => {
  function renderWithError(error: Error) {
    useMutationMock.current = {
      data: undefined,
      isError: true,
      isPending: false,
      mutate: vi.fn<(request: unknown) => void>(),
      error,
    }
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )
  }

  it("offers the upgrade in the card, with the feature on the link", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    // The background's refusal for a spent pool below Ultra carries its action.
    renderWithError(
      Object.assign(new Error("Built-in AI quota used up"), {
        code: "HOSTED_AI_QUOTA_EXHAUSTED",
        action: {
          label: "Upgrade",
          url: "https://readfrog.app/pricing?entry=extension_quota_exhausted",
        },
      }),
    )

    fireEvent.click(screen.getByRole("button", { name: "action.upgrade" }))

    const url = new URL(open.mock.calls[0]![0] as string)
    expect(url.pathname).toBe("/pricing")
    expect(url.searchParams.get("entry")).toBe("extension_quota_exhausted")
    expect(url.searchParams.get("feature")).toBe("translation_hub")
    open.mockRestore()
  })

  it("offers a guest the log-in", () => {
    renderWithError(Object.assign(new Error("Log in to use Built-in AI"), { code: "UNAUTHORIZED" }))

    expect(screen.getByRole("button", { name: "account.login" })).toBeInTheDocument()
  })

  it("offers Ultra the AI credit pack the background picked, with the feature on the link", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    renderWithError(
      Object.assign(new Error("Built-in AI quota used up"), {
        code: "HOSTED_AI_QUOTA_EXHAUSTED",
        action: {
          label: "Buy AI credit pack",
          url: "https://readfrog.app/billing/credit-packs?pack=aiCredit&entry=extension_quota_exhausted",
        },
      }),
    )

    expect(screen.queryByRole("button", { name: "action.upgrade" })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "action.buyAiCreditPack" }))

    const url = new URL(open.mock.calls[0]![0] as string)
    expect(url.pathname).toBe("/billing/credit-packs")
    expect(url.searchParams.get("pack")).toBe("aiCredit")
    expect(url.searchParams.get("entry")).toBe("extension_quota_exhausted")
    expect(url.searchParams.get("feature")).toBe("translation_hub")
    open.mockRestore()
  })

  it("offers nothing when the refusal carries no action", () => {
    renderWithError(
      Object.assign(new Error("Built-in AI quota used up"), { code: "HOSTED_AI_QUOTA_EXHAUSTED" }),
    )

    expect(screen.getByText("Built-in AI quota used up")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "action.upgrade" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "action.buyAiCreditPack" })).not.toBeInTheDocument()
  })
})

describe("TranslationCard header", () => {
  beforeEach(() => {
    providerRefState.kind = "local"
    useMutationMock.current = {
      data: "Translated text",
      isError: false,
      isPending: false,
      mutate: vi.fn<(request: unknown) => void>(),
      error: undefined,
    }
  })

  it("folds the card from its header", () => {
    const onExpandedChange = vi.fn<(expanded: boolean) => void>()
    render(
      <TranslationCard providerId="provider-1" isExpanded onExpandedChange={onExpandedChange} />,
    )

    fireEvent.click(screen.getByTitle("translationHub.collapseCard"))

    expect(onExpandedChange).toHaveBeenCalledWith(false)
  })

  it("has nothing to fold before a translation arrives", () => {
    useMutationMock.current.data = undefined
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    expect(screen.getByRole("button", { name: /Provider icon/ })).toBeDisabled()
  })

  it("keeps retry and remove in the card's menu", async () => {
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    const trigger = screen.getByRole("button", { name: "action.moreActions" })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)

    // No request has been made yet, so there is nothing to retry.
    expect(
      await screen.findByRole("menuitem", { name: "translationHub.retryTranslation" }),
    ).toHaveAttribute("aria-disabled", "true")
    expect(screen.getByRole("menuitem", { name: "translationHub.deleteCard" })).toBeInTheDocument()
  })

  it("puts copy in the header and leaves read aloud under the text", () => {
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    const header = screen.getByRole("button", { name: "action.moreActions" }).parentElement!
    const copyButtons = screen.getAllByRole("button", { name: "translationHub.copyTranslation" })
    const speakButton = screen.getByRole("button", { name: "translationHub.speakTranslation" })

    expect(copyButtons).toHaveLength(1)
    expect(header).toContainElement(copyButtons[0]!)
    expect(header).not.toContainElement(speakButton)
  })

  it("offers copy on a folded card", () => {
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded={false}
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    expect(
      screen.getByRole("button", { name: "translationHub.copyTranslation" }),
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "translationHub.speakTranslation" })).toBeNull()
  })

  it("offers copy only once there is a translation", () => {
    useMutationMock.current.data = undefined
    const { rerender } = render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )
    const rerenderCard = () =>
      rerender(
        <TranslationCard
          providerId="provider-1"
          isExpanded
          onExpandedChange={vi.fn<(expanded: boolean) => void>()}
        />,
      )
    const copyButton = () =>
      screen.queryByRole("button", { name: "translationHub.copyTranslation" })

    expect(copyButton()).toBeNull()

    useMutationMock.current.data = "Translated text"
    useMutationMock.current.isPending = true
    rerenderCard()
    expect(copyButton()).toBeNull()

    useMutationMock.current.data = undefined
    useMutationMock.current.isPending = false
    useMutationMock.current.isError = true
    useMutationMock.current.error = new Error("Provider failed")
    rerenderCard()
    expect(copyButton()).toBeNull()
  })

  it("keeps the header in view while a long card scrolls under it", () => {
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    const header = screen.getByRole("button", { name: "action.moreActions" }).parentElement!
    const card = header.parentElement!

    expect(header.className).toMatch(/\bsticky\b/)
    expect(header.className).toMatch(/\btop-0\b/)
    // A card with overflow hidden is a scroll container of its own, and its header would
    // stick inside it, which never scrolls, instead of to the page's view.
    expect(card.className).not.toMatch(/\boverflow-hidden\b/)
    expect(card.className).toMatch(/\boverflow-clip\b/)
  })

  it("scrolls a focused button in the card out from under its sticky header", () => {
    render(
      <TranslationCard
        providerId="provider-1"
        isExpanded
        onExpandedChange={vi.fn<(expanded: boolean) => void>()}
      />,
    )

    const speakButton = screen.getByRole("button", { name: "translationHub.speakTranslation" })
    const header = screen.getByRole("button", { name: "action.moreActions" }).parentElement!
    const body = header.nextElementSibling!

    expect(body).toContainElement(speakButton)
    // Wider than the 36px header, so the focus ring clears it too.
    expect(body.className).toContain("[&_button]:scroll-mt-10")
  })
})
