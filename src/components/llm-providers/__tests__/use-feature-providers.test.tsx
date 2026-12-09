// @vitest-environment jsdom
import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  DEFAULT_CHAT_PROVIDER_ID,
} from "@/utils/constants/provider-ids"
import { useFeatureProvider } from "../use-feature-providers"

describe("useFeatureProvider", () => {
  afterEach(() => {
    fakeBrowser.reset()
  })

  it("gives Chat one model, whichever of its two pickers changes it", async () => {
    const store = createStore()
    store.set(configAtom, structuredClone(DEFAULT_CONFIG))
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <Provider store={store}>{children}</Provider>
      </QueryClientProvider>
    )
    // The options page's Chat row and the model menu under the message box.
    const optionsRow = renderHook(() => useFeatureProvider("chat"), { wrapper })
    const modelMenu = renderHook(() => useFeatureProvider("chat"), { wrapper })
    // Chat starts on a model of its own, not the one the other features start on.
    expect(modelMenu.result.current.providerId).toBe(DEFAULT_CHAT_PROVIDER_ID)
    expect(DEFAULT_CHAT_PROVIDER_ID).not.toBe(DEFAULT_BUILT_IN_AI_PROVIDER_ID)

    await act(async () => {
      optionsRow.result.current.setProviderId("openai-default")
    })
    expect(modelMenu.result.current.providerId).toBe("openai-default")
    expect(store.get(configAtom).chat.providerId).toBe("openai-default")

    await act(async () => {
      modelMenu.result.current.setProviderId(DEFAULT_BUILT_IN_AI_PROVIDER_ID)
    })
    expect(optionsRow.result.current.providerId).toBe(DEFAULT_BUILT_IN_AI_PROVIDER_ID)
  })

  it("offers Chat the LLM providers and the Built-in AI models, and no translator", () => {
    const store = createStore()
    store.set(configAtom, structuredClone(DEFAULT_CONFIG))
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useFeatureProvider("chat"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          <Provider store={store}>{children}</Provider>
        </QueryClientProvider>
      ),
    })

    const ids = result.current.providers.map((provider) => provider.id)
    expect(ids).toContain(DEFAULT_BUILT_IN_AI_PROVIDER_ID)
    expect(ids).toContain("openai-default")
    expect(ids).not.toContain("microsoft-translate-default")
    expect(ids).not.toContain("google-translate-default")
  })
})
