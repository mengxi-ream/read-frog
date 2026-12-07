// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { MemoryRouter } from "react-router"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { CustomActionCardList } from "../action-card-list"

// The model list only picks a new action's model, which these cases never add.
vi.mock("@/components/llm-providers/use-built-in-ai-models", () => ({
  useBuiltInAiModels: () => ({ models: null, isLive: false }),
}))

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

afterAll(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("CustomActionCardList", () => {
  it("orders Add, custom actions, then the built-in Dictionary", () => {
    const store = createStore()
    const config = structuredClone(DEFAULT_CONFIG)
    const dictionary = getBuiltInDictionaryAction(config.selectionToolbar)
    config.selectionToolbar.customActions = [
      {
        ...dictionary,
        id: "custom-action",
        name: "Custom action",
      },
    ]
    store.set(configAtom, config)

    render(
      <Provider store={store}>
        <MemoryRouter>
          <CustomActionCardList />
        </MemoryRouter>
      </Provider>,
    )

    const addButton = screen.getByRole("button", {
      name: i18n.t("options.selectionToolbar.customActions.add"),
    })
    const customAction = screen.getByText("Custom action")
    const builtInDictionary = screen.getByText(dictionary.name)

    expect(screen.getByRole("switch", { name: "Custom action" })).toBeInTheDocument()
    expect(screen.getByRole("switch", { name: dictionary.name })).toBeInTheDocument()
    expect(
      addButton.compareDocumentPosition(customAction) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      customAction.compareDocumentPosition(builtInDictionary) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it("marks an action whose own settings conflict as needing a fix, and only that one", () => {
    const store = createStore()
    const config = structuredClone(DEFAULT_CONFIG)
    const dictionary = getBuiltInDictionaryAction(config.selectionToolbar)
    const [field] = dictionary.outputSchema
    if (!field) throw new Error("Dictionary has no output field")
    config.selectionToolbar.customActions = [
      {
        ...dictionary,
        id: "conflicting",
        name: "Conflicting action",
        outputSchema: [field, { ...field, id: "same-name-field" }],
      },
      { ...dictionary, id: "fine", name: "Fine action" },
    ]
    store.set(configAtom, config)

    render(
      <Provider store={store}>
        <MemoryRouter>
          <CustomActionCardList />
        </MemoryRouter>
      </Provider>,
    )

    const badges = screen.getAllByText(i18n.t("configReference.actionNeedsFix"))
    expect(badges).toHaveLength(1)
    // The card the badge sits on: its nearest ancestor with an action switch.
    let card = badges[0]!.parentElement
    while (card && !within(card).queryByRole("switch")) card = card.parentElement
    expect(card).not.toBeNull()
    expect(within(card!).getByRole("switch", { name: "Conflicting action" })).toBeInTheDocument()
    expect(within(card!).queryByText("Fine action")).toBeNull()
  })

  it("lists the built-in Improve Writing, turned on", () => {
    const store = createStore()
    store.set(configAtom, structuredClone(DEFAULT_CONFIG))

    render(
      <Provider store={store}>
        <MemoryRouter>
          <CustomActionCardList />
        </MemoryRouter>
      </Provider>,
    )

    const name = i18n.t("options.selectionToolbar.customActions.templates.improveWriting.name")
    expect(document.querySelector('[data-action-id="default-improve-writing"]')).toHaveTextContent(
      name,
    )
    expect(screen.getByRole("switch", { name })).toBeChecked()
  })

  it("shows New on Sentence Analysis and Improve Writing, Updated on Dictionary, during the badge window", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 9, 2))
    const store = createStore()
    store.set(configAtom, structuredClone(DEFAULT_CONFIG))

    render(
      <Provider store={store}>
        <MemoryRouter>
          <CustomActionCardList />
        </MemoryRouter>
      </Provider>,
    )

    const dictionary = document.querySelector('[data-action-id="default-dictionary"]')!
    const sentenceAnalysis = document.querySelector('[data-action-id="default-sentence-analysis"]')!
    expect(dictionary).toHaveTextContent(
      i18n.t("options.selectionToolbar.customActions.badges.updated"),
    )
    expect(sentenceAnalysis).toHaveTextContent(
      i18n.t("options.selectionToolbar.customActions.badges.new"),
    )
    expect(document.querySelector('[data-action-id="default-improve-writing"]')).toHaveTextContent(
      i18n.t("options.selectionToolbar.customActions.badges.new"),
    )
  })
})
