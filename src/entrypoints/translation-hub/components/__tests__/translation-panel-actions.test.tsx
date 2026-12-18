// @vitest-environment jsdom

import type { HubActionRun } from "../../atoms"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { i18n } from "@/utils/i18n"
import {
  hubActionRunAtom,
  hubResultViewAtom,
  inputTextAtom,
  translationCardExpandedStateAtom,
} from "../../atoms"
import { TranslationPanelActions } from "../translation-panel-actions"

vi.mock("@/components/llm-providers/use-built-in-ai-models", () => ({
  useBuiltInAiModels: () => ({ models: [] }),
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

/** DeepSeek answers actions; Google only translates, and its card is collapsed. */
function renderActions(view: "translation" | "action") {
  const config = structuredClone(DEFAULT_CONFIG)
  config.translationHub.selectedProviderIds = ["deepseek-default", "google-translate-default"]
  const store = createStore()
  store.set(configAtom, config)
  store.set(inputTextAtom, INPUT)
  store.set(translationCardExpandedStateAtom, { "google-translate-default": false })
  if (view === "action") {
    store.set(hubActionRunAtom, RUN)
    store.set(hubResultViewAtom, "action")
  }
  render(
    <Provider store={store}>
      <TranslationPanelActions />
    </Provider>,
  )
  return store
}

function button(key: "translationHub.expandAllCards" | "translationHub.collapseAllCards") {
  return screen.getByRole("button", { name: i18n.t(key) })
}

describe("TranslationPanelActions", () => {
  afterEach(cleanup)

  it("counts every selected provider's card among the translations", () => {
    renderActions("translation")

    expect(button("translationHub.expandAllCards")).toBeEnabled()
  })

  it("counts and changes only the AI models' cards among an action's results", () => {
    const store = renderActions("action")
    expect(button("translationHub.expandAllCards")).toBeDisabled()

    fireEvent.click(button("translationHub.collapseAllCards"))
    fireEvent.click(button("translationHub.expandAllCards"))

    expect(store.get(translationCardExpandedStateAtom)).toEqual({
      "deepseek-default": true,
      "google-translate-default": false,
    })
  })
})
