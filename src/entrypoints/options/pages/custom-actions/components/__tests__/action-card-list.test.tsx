// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { MemoryRouter } from "react-router"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInActions, getBuiltInDictionaryAction } from "@/utils/custom-actions"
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

describe("CustomActionCardList", () => {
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

  // The list is narrow, and two names begin with the same words.
  describe("a name on a card, a built-in action's and the user's own", () => {
    const OWN = "An action of my own with a long name"
    const tooltip = () => document.querySelector("[data-slot='tooltip-content']")

    /** The cards with every name `nameWidth` wide in a box of 120: jsdom lays nothing out. */
    function renderNames(nameWidth: number) {
      vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(nameWidth)
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(120)
      const store = createStore()
      const config = structuredClone(DEFAULT_CONFIG)
      config.selectionToolbar.customActions = [
        { ...getBuiltInDictionaryAction(config.selectionToolbar), id: "own", name: OWN },
      ]
      store.set(configAtom, config)
      render(
        <Provider store={store}>
          <MemoryRouter>
            <CustomActionCardList />
          </MemoryRouter>
        </Provider>,
      )
      return [OWN, getBuiltInActions(config.selectionToolbar)[2]!.name]
    }

    function hover(name: string) {
      const label = screen.getByText(name)
      fireEvent.mouseEnter(label)
      fireEvent.focus(label)
      return () => {
        fireEvent.mouseLeave(label)
        fireEvent.blur(label)
      }
    }

    afterEach(() => vi.restoreAllMocks())

    it("shows in full on hover when it is cut short", async () => {
      for (const name of renderNames(240)) {
        const leave = hover(name)
        await waitFor(() => expect(tooltip()).toHaveTextContent(name))
        leave()
        await waitFor(() => expect(tooltip()).toBeNull())
      }
    })

    it("has no tooltip when it fits", async () => {
      for (const name of renderNames(120)) {
        hover(name)
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(tooltip()).toBeNull()
      }
    })
  })

  it("lists the built-in actions in their order, the one with words off and marked new", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 2) })
    try {
      const store = createStore()
      store.set(configAtom, structuredClone(DEFAULT_CONFIG))
      const { container } = render(
        <Provider store={store}>
          <MemoryRouter>
            <CustomActionCardList />
          </MemoryRouter>
        </Provider>,
      )

      const cards = [...container.querySelectorAll<HTMLElement>("[data-action-id]")]
      expect(cards.map((card) => card.dataset.actionId)).toEqual([
        "default-dictionary",
        "default-sentence-analysis",
        "default-sentence-analysis-with-words",
        "default-improve-writing",
      ])
      expect(cards.map((card) => within(card).getByRole("switch").ariaChecked)).toEqual([
        "true",
        "true",
        "false",
        "true",
      ])
      const isNew = i18n.t("options.selectionToolbar.customActions.badges.new")
      expect(cards.map((card) => within(card).queryByText(isNew) !== null)).toEqual([
        false,
        false,
        true,
        false,
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})
