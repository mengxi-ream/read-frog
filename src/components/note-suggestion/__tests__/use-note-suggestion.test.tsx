import type { LLMProviderConfig } from "@read-frog/providers"
// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { NoteSuggestionFireInput } from "../use-note-suggestion"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { isLLMProviderConfig } from "@read-frog/providers"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_SYNC_LOCKED_STORAGE_KEY } from "@/utils/config-sync/constants"
import { configSyncLockedAtom } from "@/utils/config-sync/locked"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { testHostedAiModels } from "@/utils/hosted-ai/__tests__/test-models"
import { DOCUMENT_PAGE_SOURCE, pastedTextPageSource } from "@/utils/page-source"

const streamBackgroundNoteSuggestionMock = vi.fn<(...args: any[]) => any>()
const validateNoteSuggestionMock = vi.fn<(...args: any[]) => any>()
const getOrCreateWebPageContextMock = vi.fn<(...args: any[]) => any>()
const hostedStatusMock = vi.fn<(...args: any[]) => any>()

vi.mock("@/utils/content-script/background-stream-client", () => ({
  streamBackgroundNoteSuggestion: (...args: any[]) => streamBackgroundNoteSuggestionMock(...args),
}))
vi.mock("@/utils/note-suggestion/validate", () => ({
  validateNoteSuggestion: (...args: any[]) => validateNoteSuggestionMock(...args),
}))
vi.mock("@/utils/host/translate/webpage-context", () => ({
  getOrCreateWebPageContext: (...args: any[]) => getOrCreateWebPageContextMock(...args),
}))
// The status request is owned by the background (it holds the shared cache), so
// the hook reaches it through the message channel rather than the oRPC client.
vi.mock("@/utils/message", () => ({
  sendMessage: (...args: any[]) => hostedStatusMock(...args),
}))

const { useNoteSuggestion } = await import("../use-note-suggestion")

function wrapper(store: ReturnType<typeof createStore>) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <Provider store={store}>{children}</Provider>
  }
}

const LLM_PROVIDER_CONFIG = {
  ...DEFAULT_CONFIG.providersConfig.find(
    (providerConfig): providerConfig is LLMProviderConfig =>
      isLLMProviderConfig(providerConfig) && providerConfig.provider === "openai",
  )!,
  apiKey: "sk-test",
}

const LOCAL_PROVIDER_REF = {
  kind: "local",
  id: LLM_PROVIDER_CONFIG.id,
  name: LLM_PROVIDER_CONFIG.name,
  config: LLM_PROVIDER_CONFIG,
} satisfies NoteSuggestionFireInput["provider"]

const SYSTEM_PROVIDER_REF = {
  kind: "system",
  id: "read-frog-ai:gpt-6-luna",
  name: "GPT-6 Luna",
  model: "gpt-6-luna",
} satisfies NoteSuggestionFireInput["provider"]

const VALID_ENVELOPE = {
  output: {
    summaryFieldName: null,
    notes: [{ fields: [{ name: "Word", value: "ephemeral" }] }],
  },
  thinking: { status: "complete", text: "" },
}

const EMPTY_NOTES_ENVELOPE = {
  output: {
    summaryFieldName: null,
    notes: [],
  },
  thinking: { status: "complete", text: "" },
}

const VALIDATED_SUGGESTION = {
  notes: [{ term: "ephemeral" }],
  summaryFieldName: null,
}

function createHostedStatus(available: boolean, models = testHostedAiModels()) {
  return {
    featureStatus: {
      noteSuggestion: {
        normal: available
          ? { available: true }
          : { available: false, unavailableReason: "quota_exhausted" },
      },
    },
    creditPools: [],
    models,
  }
}

const fireInput = (
  sessionKey: string,
  provider: NoteSuggestionFireInput["provider"] = LOCAL_PROVIDER_REF,
): NoteSuggestionFireInput => ({
  sessionKey,
  selectionText: "ephemeral",
  savedSelectionText: "ephemeral",
  paragraphsText: "The ephemeral beauty of cherry blossoms.",
  targetLangName: "Simplified Chinese",
  webTitle: "Sakura",
  page: DOCUMENT_PAGE_SOURCE,
  provider,
})

/** Flushes the hook's async run chain (status gate, stream). */
async function flushRun() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe("useNoteSuggestion", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getOrCreateWebPageContextMock.mockResolvedValue({
      url: "https://example.com/article",
      webTitle: "Article",
      webDescription: "",
      webContent: "Cached article body",
    })
    streamBackgroundNoteSuggestionMock.mockResolvedValue(VALID_ENVELOPE)
    validateNoteSuggestionMock.mockReturnValue(VALIDATED_SUGGESTION)
    hostedStatusMock.mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanup()
    fakeBrowser.reset()
  })

  it("re-fires and replaces the suggestion when the composite key changes, but not for the same key", async () => {
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    // First fire for key A → one request, suggestion tagged with A.
    act(() => result.current.maybeFire(fireInput("5:langZH:0")))
    await waitFor(() => expect(result.current.suggestion?.sessionKey).toBe("5:langZH:0"))
    expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1)

    // Same key again (e.g. an extra effect run) → guard blocks, no new request.
    act(() => result.current.maybeFire(fireInput("5:langZH:0")))
    await Promise.resolve()
    expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1)

    // Different key (target language changed) → new request, suggestion replaced.
    validateNoteSuggestionMock.mockReturnValueOnce({
      ...VALIDATED_SUGGESTION,
      notes: [{ term: "ephemeral-ja" }],
    })
    act(() => result.current.maybeFire(fireInput("5:langJA:0")))
    await waitFor(() => expect(result.current.suggestion?.sessionKey).toBe("5:langJA:0"))
    expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(2)
  })

  it("uses the user's provider for the request and classifies it in the result", async () => {
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await waitFor(() => expect(result.current.suggestion).not.toBeNull())

    expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: LLM_PROVIDER_CONFIG.id }),
      expect.anything(),
    )
    // A local provider never consults the hosted availability gate.
    expect(hostedStatusMock).not.toHaveBeenCalled()
    expect(result.current.suggestion?.analyticsProvider).toEqual({
      provider: "openai",
      backend_kind: "llm",
    })
  })

  it("sends nothing to a preset service the user has set no key for", async () => {
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )
    const ifapi = DEFAULT_CONFIG.providersConfig.find(
      (providerConfig): providerConfig is LLMProviderConfig =>
        isLLMProviderConfig(providerConfig) && providerConfig.provider === "ifapi",
    )!
    const localRef = (config: LLMProviderConfig) =>
      ({ kind: "local", id: config.id, name: config.name, config }) as const

    act(() => result.current.maybeFire(fireInput("1:lang:0", localRef(ifapi))))
    await flushRun()
    expect(ifapi.apiKey).toBeUndefined()
    expect(streamBackgroundNoteSuggestionMock).not.toHaveBeenCalled()

    // Ollama and custom endpoints are the user's own servers, which may need no key.
    const ollama = { ...structuredClone(ifapi), id: "ollama-1", provider: "ollama" }
    const custom = { ...structuredClone(ifapi), id: "custom-1", provider: "openai-compatible" }
    for (const [index, config] of [ollama, custom].entries()) {
      act(() =>
        result.current.maybeFire(
          fireInput(`${index + 2}:lang:0`, localRef(config as LLMProviderConfig)),
        ),
      )
      await waitFor(() =>
        expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(index + 1),
      )
    }
  })

  it("answers only to its own switch, and takes a given page instead of reading the document", async () => {
    const config = structuredClone(DEFAULT_CONFIG)
    config.selectionToolbar.noteSuggestion.enabled = false
    config.translationHub.noteSuggestion = true
    await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
    const store = createStore()
    store.set(configAtom, config)
    const popover = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )
    const hub = renderHook(() => useNoteSuggestion("translationHub.noteSuggestion"), {
      wrapper: wrapper(store),
    })
    const pasted = "The ephemeral beauty of cherry blossoms."

    act(() => popover.result.current.maybeFire(fireInput("1:lang:0")))
    act(() =>
      hub.result.current.maybeFire({ ...fireInput("1000"), page: pastedTextPageSource(pasted) }),
    )
    await waitFor(() => expect(hub.result.current.suggestion?.sessionKey).toBe("1000"))

    expect(popover.result.current.suggestion).toBeNull()
    expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1)
    expect(getOrCreateWebPageContextMock).not.toHaveBeenCalled()
    expect(JSON.stringify(streamBackgroundNoteSuggestionMock.mock.calls[0])).toContain(pasted)
  })

  it("sends the hosted payload for a system provider without local provider knobs", async () => {
    hostedStatusMock.mockResolvedValue(createHostedStatus(true))
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0", SYSTEM_PROVIDER_REF)))
    await waitFor(() => expect(result.current.suggestion).not.toBeNull())

    expect(hostedStatusMock).toHaveBeenCalledTimes(1)

    const request = streamBackgroundNoteSuggestionMock.mock.calls[0]![0]
    // Exact shape: no providerOptions, reasoning, or temperature leak into the
    // hosted payload — the server owns those knobs.
    expect(request).toEqual({
      providerId: SYSTEM_PROVIDER_REF.id,
      requestId: expect.any(String),
      instructions: expect.any(String),
      prompt: expect.any(String),
      // The title, paragraphs and page text are context, the selection content.
      builtInAiDiagnostics: { contextChars: 6 + 40 + 19, contentChars: 9, meta: { v: 1 } },
    })
    // Hosted envelope contract: the prompts describe the contract's
    // action+notes shape (with the pinned inert action fields).
    expect(request.instructions).toContain('"action"')
    expect(request.instructions).toContain("createNewDictionaryAction")
    expect(request.instructions).toContain("targetActionId")
  })

  it("classifies a system provider suggestion as Built-in AI", async () => {
    hostedStatusMock.mockResolvedValue(createHostedStatus(true))
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0", SYSTEM_PROVIDER_REF)))
    await waitFor(() => expect(result.current.suggestion).not.toBeNull())

    expect(result.current.suggestion?.analyticsProvider).toEqual({
      provider: "read-frog-built-in-ai",
      backend_kind: "llm",
      built_in_ai_model: "gpt-6-luna",
    })
  })

  it("skips silently and completes the session when the hosted tier is unavailable", async () => {
    hostedStatusMock.mockResolvedValue(createHostedStatus(false))
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0", SYSTEM_PROVIDER_REF)))
    await waitFor(() => expect(hostedStatusMock).toHaveBeenCalledTimes(1))
    await flushRun()

    expect(streamBackgroundNoteSuggestionMock).not.toHaveBeenCalled()
    expect(result.current.suggestion).toBeNull()

    // The session is marked complete: the same key neither re-checks the
    // status nor fires a request.
    act(() => result.current.maybeFire(fireInput("1:lang:0", SYSTEM_PROVIDER_REF)))
    await flushRun()
    expect(hostedStatusMock).toHaveBeenCalledTimes(1)
    expect(streamBackgroundNoteSuggestionMock).not.toHaveBeenCalled()
  })

  // A newer build changed the action: this build does not run it (`locked.ts`), so its card
  // never saves a Notebase connection that no sync would carry.
  it("stays quiet while its action needs an update", async () => {
    const locked = [`builtin_action/${BUILT_IN_DICTIONARY_ACTION_ID}`]
    // What the locked list reads once mounted.
    await fakeBrowser.storage.local.set({ [CONFIG_SYNC_LOCKED_STORAGE_KEY]: locked })
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    store.set(configSyncLockedAtom, new Set(locked))
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await flushRun()

    expect(DEFAULT_CONFIG.selectionToolbar.noteSuggestion.actionId).toBe(
      BUILT_IN_DICTIONARY_ACTION_ID,
    )
    expect(streamBackgroundNoteSuggestionMock).not.toHaveBeenCalled()
    expect(result.current.suggestion).toBeNull()

    // Updated, the action is no longer locked: the suggestion runs again.
    act(() => store.set(configSyncLockedAtom, new Set<string>()))
    act(() => result.current.maybeFire(fireInput("2:lang:0")))
    await waitFor(() => expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1))
  })

  it("skips silently when the server says the model cannot run now", async () => {
    hostedStatusMock.mockResolvedValue(
      createHostedStatus(true, testHostedAiModels({ "gpt-6-luna": { available: false } })),
    )
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0", SYSTEM_PROVIDER_REF)))
    await waitFor(() => expect(hostedStatusMock).toHaveBeenCalledTimes(1))
    await flushRun()

    // A suggestion nobody asked for never raises an error about the model.
    expect(streamBackgroundNoteSuggestionMock).not.toHaveBeenCalled()
    expect(result.current.suggestion).toBeNull()
  })

  it("fails open and fires when the hosted status check itself fails", async () => {
    hostedStatusMock.mockRejectedValue(new Error("status endpoint down"))
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0", SYSTEM_PROVIDER_REF)))
    await waitFor(() => expect(result.current.suggestion).not.toBeNull())

    expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1)
  })

  it("uses the configured action snapshot even when the action is disabled", async () => {
    const store = createStore()
    const config = structuredClone(DEFAULT_CONFIG)
    config.selectionToolbar.builtInActions.dictionary.enabled = false
    config.selectionToolbar.customActions = []
    store.set(configAtom, config)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await waitFor(() => expect(result.current.suggestion).not.toBeNull())

    expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1)
    expect(result.current.suggestion?.actionSnapshot).toMatchObject({
      id: "default-dictionary",
      enabled: false,
    })
  })

  it("uses only the action configured for Note suggestion", async () => {
    const store = createStore()
    const config = structuredClone(DEFAULT_CONFIG)
    const customAction: SelectionToolbarCustomAction = {
      id: "custom-dictionary",
      name: "Custom Dictionary",
      enabled: true,
      icon: "tabler:book-2",
      providerId: LLM_PROVIDER_CONFIG.id,
      systemPrompt: "system",
      prompt: "prompt",
      outputSchema: [
        {
          id: "custom-term",
          name: "Word",
          type: "string",
          description: "The vocabulary term",
        },
      ],
    }
    config.selectionToolbar.builtInActions.dictionary.enabled = false
    config.selectionToolbar.customActions = [customAction]
    config.selectionToolbar.noteSuggestion.actionId = customAction.id
    store.set(configAtom, config)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    // The note keeps the selection as saved, not as the prompt quotes it.
    act(() =>
      result.current.maybeFire({
        ...fireInput("disabled-built-in:lang:0"),
        savedSelectionText: "ephemeral, as saved",
      }),
    )
    await waitFor(() => expect(result.current.suggestion).not.toBeNull())

    const request = streamBackgroundNoteSuggestionMock.mock.calls[0]![0]
    expect(request.instructions).toContain("## Selected Action System Prompt\nsystem")
    expect(request.instructions).not.toContain("createNewDictionaryAction")
    expect(request.instructions).not.toContain("targetActionId")
    expect(request.prompt).toContain("## Selected Action User Prompt\nprompt")
    expect(request.prompt).toContain('- key: "Word"')
    expect(request.prompt).toContain("Cached article body")
    expect(validateNoteSuggestionMock).toHaveBeenCalledWith({
      envelope: expect.any(Object),
      action: customAction,
      selection: "ephemeral, as saved",
    })
    expect(result.current.suggestion?.actionSnapshot.id).toBe(customAction.id)
  })

  it("stays silent and completes the session when the request rejects", async () => {
    streamBackgroundNoteSuggestionMock.mockRejectedValue(new Error("provider exploded"))
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await waitFor(() => expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1))
    await flushRun()
    expect(result.current.suggestion).toBeNull()

    // Failure completes the session: the same key does not retry, but a new
    // key (next popover session) fires again — no persistent backoff.
    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await flushRun()
    expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1)
    act(() => result.current.maybeFire(fireInput("2:lang:0")))
    await waitFor(() => expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(2))
  })

  it("discards a schema/semantically invalid envelope without a card", async () => {
    validateNoteSuggestionMock.mockReturnValue(null)
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await waitFor(() => expect(validateNoteSuggestionMock).toHaveBeenCalledTimes(1))
    await flushRun()
    expect(result.current.suggestion).toBeNull()
  })

  it("treats a valid empty-notes response as a success without a card", async () => {
    streamBackgroundNoteSuggestionMock.mockResolvedValue(EMPTY_NOTES_ENVELOPE)
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await waitFor(() => expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1))
    await flushRun()
    expect(validateNoteSuggestionMock).not.toHaveBeenCalled()
    expect(result.current.suggestion).toBeNull()

    // The session is completed: no re-fire for the same key.
    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await Promise.resolve()
    expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1)
  })

  it("treats a dropped stream port as neutral and allows a later retry", async () => {
    streamBackgroundNoteSuggestionMock.mockRejectedValueOnce(
      new Error("Stream disconnected unexpectedly"),
    )
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await waitFor(() => expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1))
    await act(async () => {
      await Promise.resolve()
    })

    // The session was not marked completed, so the same key may retry.
    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await waitFor(() => expect(result.current.suggestion?.sessionKey).toBe("1:lang:0"))
    expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(2)
  })

  it("renders no card and keeps the session retryable when the request aborts", async () => {
    streamBackgroundNoteSuggestionMock.mockRejectedValue(
      new DOMException("stream aborted", "AbortError"),
    )
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const { result } = renderHook(
      () => useNoteSuggestion("selectionToolbar.translate.noteSuggestion"),
      { wrapper: wrapper(store) },
    )

    act(() => result.current.maybeFire(fireInput("1:lang:0")))
    await waitFor(() => expect(streamBackgroundNoteSuggestionMock).toHaveBeenCalledTimes(1))
    // Give the rejection handler a chance to run before asserting.
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.suggestion).toBeNull()
  })
})
