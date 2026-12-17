// @vitest-environment jsdom

import type { Atom } from "jotai"
import type { ReactNode } from "react"
import type { HubActionRun } from "../../atoms"
import type { CustomActionRequest } from "@/components/custom-action/atoms"
import { cleanup, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { formatUiList, i18n } from "@/utils/i18n"
import { inputTextAtom } from "../../atoms"
import { ActionResults } from "../action-results"

/** The request each card was given, by its provider. */
const requestAtoms = vi.hoisted(() => new Map<string, unknown>())

vi.mock("@/components/custom-action/custom-action-panel", () => ({
  CustomActionPanel: {
    Root: ({
      requestAtom,
      providerId,
      children,
    }: {
      requestAtom: Atom<CustomActionRequest | null>
      providerId: string
      children: ReactNode
    }) => {
      requestAtoms.set(providerId, requestAtom)
      return <section aria-label={providerId}>{children}</section>
    },
    Content: () => null,
    Footer: () => null,
  },
  useCustomActionPanel: () => ({ isRunning: false }),
}))

vi.mock("@/components/llm-providers/use-built-in-ai-models", () => ({
  useBuiltInAiModels: () => ({ models: [] }),
}))

vi.mock("@/components/providers/theme-provider", () => ({
  useTheme: () => ({ theme: "light" }),
}))

vi.mock("@/components/ui/selection-popover/selection-source-content", () => ({
  SelectionSourceContent: ({ text }: { text: string }) => <p>{text}</p>,
}))

const INPUT = "The committee postponed the decision."

const RUN: HubActionRun = {
  id: 1,
  actionId: BUILT_IN_DICTIONARY_ACTION_ID,
  actionName: "Dictionary",
  inputText: INPUT,
  selectionText: "committee",
  paragraphsText: INPUT,
  sourceLanguage: "en",
  targetLanguage: "zh-Hans",
}

function providerName(id: string) {
  const provider = DEFAULT_CONFIG.providersConfig.find((config) => config.id === id)
  if (!provider) throw new Error(`No default provider ${id}`)
  return provider.name
}

async function renderResults(selectedProviderIds: string[]) {
  const config = structuredClone(DEFAULT_CONFIG)
  config.translationHub.selectedProviderIds = selectedProviderIds
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  store.set(inputTextAtom, INPUT)
  render(
    <Provider store={store}>
      <ActionResults run={RUN} compact={false} />
    </Provider>,
  )
  return store
}

describe("ActionResults", () => {
  afterEach(() => {
    cleanup()
    requestAtoms.clear()
    fakeBrowser.reset()
  })

  it("gives each AI model a card with a request of its own, and names the translators in a line", async () => {
    const store = await renderResults([
      "deepseek-default",
      "google-translate-default",
      "openai-default",
      "microsoft-translate-default",
    ])

    expect(screen.getAllByRole("region").map((card) => card.getAttribute("aria-label"))).toEqual([
      "deepseek-default",
      "openai-default",
    ])
    const deepseekRequestAtom = requestAtoms.get("deepseek-default")
    expect(deepseekRequestAtom).not.toBe(requestAtoms.get("openai-default"))
    const request = store.get(deepseekRequestAtom as Atom<CustomActionRequest | null>)
    expect(request).toMatchObject({
      selectionText: "committee",
      page: { kind: "given", content: INPUT },
    })
    expect(
      screen.getByText(
        i18n.t("translationHub.translationOnlyProviders", [
          formatUiList([
            providerName("google-translate-default"),
            providerName("microsoft-translate-default"),
          ]),
        ]),
      ),
    ).toBeInTheDocument()
  })

  it("says so when no selected provider runs AI actions", async () => {
    await renderResults(["google-translate-default", "microsoft-translate-default"])

    expect(screen.queryAllByRole("region")).toHaveLength(0)
    expect(screen.getByText(i18n.t("translationHub.noAiModels"))).toBeInTheDocument()
  })
})
