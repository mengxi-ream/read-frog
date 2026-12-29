// @vitest-environment jsdom

import type { TranslateRequest } from "../../atoms"
import type { NoteSuggestionFireInput } from "@/components/note-suggestion/use-note-suggestion"
import type { Config } from "@/types/config/config"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { translateRequestAtom } from "../../atoms"
import { HubNoteSuggestion } from "../note-suggestion"

const mocks = vi.hoisted(() => ({
  maybeFire: vi.fn<(input: NoteSuggestionFireInput) => void>(),
  cancel: vi.fn<() => void>(),
  markShownOnce: vi.fn<(sessionKey: string) => boolean>(),
  suggestion: { current: null as { sessionKey: string } | null },
  cardMarkShownOnce: { current: null as ((sessionKey: string) => boolean) | null },
  cardMounts: { current: 0 },
}))

vi.mock("@/components/note-suggestion/use-note-suggestion", () => ({
  useNoteSuggestion: () => ({
    suggestion: mocks.suggestion.current,
    maybeFire: mocks.maybeFire,
    cancel: mocks.cancel,
    markShownOnce: mocks.markShownOnce,
  }),
}))

vi.mock("@/components/note-suggestion/note-suggestion-card", async () => {
  const { useEffect } = await import("react")
  return {
    NoteSuggestionCard: ({
      feature,
      markShownOnce,
    }: {
      feature: string
      markShownOnce: (sessionKey: string) => boolean
    }) => {
      mocks.cardMarkShownOnce.current = markShownOnce
      useEffect(() => {
        mocks.cardMounts.current += 1
      }, [])
      return <div data-testid="note-suggestion-card">{feature}</div>
    },
  }
})

const INPUT = "The committee postponed the decision."

function translateRequest(timestamp: number): TranslateRequest {
  return {
    inputText: INPUT,
    sourceLanguage: "auto",
    targetLanguage: DEFAULT_CONFIG.language.targetCode,
    timestamp,
    promptConfig: DEFAULT_CONFIG.pageTranslation.customPromptsConfig,
  }
}

async function renderRow(configure?: (config: Config) => void, shown = true) {
  const config = structuredClone(DEFAULT_CONFIG)
  configure?.(config)
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  store.set(translateRequestAtom, translateRequest(1000))
  const row = (inSight: boolean) => (
    <Provider store={store}>
      <HubNoteSuggestion shown={inSight} />
    </Provider>
  )
  const { rerender } = render(row(shown))
  return { store, setShown: (next: boolean) => rerender(row(next)) }
}

function turnOn(config: Config) {
  config.translationHub.noteSuggestion = true
}

/** As the card's own switch does. */
function setSwitch(store: ReturnType<typeof createStore>, on: boolean) {
  const config = structuredClone(store.get(configAtom))
  config.translationHub.noteSuggestion = on
  act(() => store.set(configAtom, config))
}

describe("HubNoteSuggestion", () => {
  beforeEach(() => {
    mocks.suggestion.current = null
    mocks.cardMounts.current = 0
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    fakeBrowser.reset()
  })

  it("starts off, as a row with its switch, and asks for nothing", async () => {
    await renderRow()

    expect(screen.getByRole("switch")).not.toBeChecked()
    expect(mocks.maybeFire).not.toHaveBeenCalled()
  })

  it("asks for the translation on screen once its switch turns on, with the input as the page", async () => {
    const { store } = await renderRow()

    fireEvent.click(screen.getByRole("switch"))

    await waitFor(() => expect(mocks.maybeFire).toHaveBeenCalledTimes(1))
    expect(mocks.maybeFire).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionKey: "1000",
        selectionText: INPUT,
        page: { kind: "given", title: "", url: "", content: INPUT },
      }),
    )
    expect(store.get(configAtom).translationHub.noteSuggestion).toBe(true)
    // The selection popover keeps its own switch.
    expect(store.get(configAtom).selectionToolbar.noteSuggestion.enabled).toBe(true)
  })

  it("asks once per translation", async () => {
    const { store } = await renderRow(turnOn)
    expect(mocks.maybeFire).toHaveBeenCalledTimes(1)

    act(() => store.set(translateRequestAtom, translateRequest(2000)))

    expect(mocks.maybeFire).toHaveBeenCalledTimes(2)
    expect(mocks.maybeFire).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionKey: "2000" }),
    )
  })

  it("asks for nothing while the hub's switch is off, whatever the popover's is", async () => {
    const { store } = await renderRow((config) => {
      config.selectionToolbar.noteSuggestion.enabled = true
    })

    act(() => store.set(translateRequestAtom, translateRequest(2000)))

    expect(mocks.maybeFire).not.toHaveBeenCalled()
  })

  it("shows the card in place of the row for the translation on screen only", async () => {
    mocks.suggestion.current = { sessionKey: "1000" }
    const { store } = await renderRow(turnOn)

    expect(screen.getByTestId("note-suggestion-card")).toHaveTextContent(
      "translationHub.noteSuggestion",
    )

    act(() => store.set(translateRequestAtom, translateRequest(2000)))

    expect(screen.queryByTestId("note-suggestion-card")).not.toBeInTheDocument()
    expect(screen.getByRole("switch")).toBeChecked()
  })

  // What the card saved lives in the card: mounted anew, it would offer to save the same notes.
  it("keeps the card mounted while its switch is off, with the row in its place", async () => {
    mocks.suggestion.current = { sessionKey: "1000" }
    mocks.markShownOnce.mockReturnValue(true)
    const { store } = await renderRow(turnOn)

    setSwitch(store, false)

    expect(screen.getByTestId("note-suggestion-card")).not.toBeVisible()
    expect(mocks.cardMarkShownOnce.current?.("1000")).toBe(false)
    expect(screen.getByRole("switch")).not.toBeChecked()

    setSwitch(store, true)

    expect(screen.getByTestId("note-suggestion-card")).toBeVisible()
    expect(mocks.cardMarkShownOnce.current?.("1000")).toBe(true)
    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
    expect(mocks.cardMounts.current).toBe(1)
  })

  // It stays mounted under the action's tab and the side panel's other tools.
  it("lets the card count itself shown only while it is in sight", async () => {
    mocks.suggestion.current = { sessionKey: "1000" }
    mocks.markShownOnce.mockReturnValue(true)
    const { setShown } = await renderRow(turnOn, false)

    expect(mocks.cardMarkShownOnce.current?.("1000")).toBe(false)
    expect(mocks.markShownOnce).not.toHaveBeenCalled()

    setShown(true)

    expect(mocks.cardMarkShownOnce.current?.("1000")).toBe(true)
    expect(mocks.markShownOnce).toHaveBeenCalledWith("1000")
  })
})
