// @vitest-environment jsdom

import type { HubActionRun } from "../../atoms"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { i18n } from "@/utils/i18n"
import { hubActionRunAtom, hubResultViewAtom, inputTextAtom } from "../../atoms"
import { HubResults } from "../hub-results"

const mounts = vi.hoisted(() => ({ translations: 0, actionResults: 0 }))

vi.mock("../translation-panel", async () => {
  const { useEffect } = await import("react")
  return {
    TranslationPanel: () => {
      useEffect(() => {
        mounts.translations += 1
      }, [])
      return <div data-testid="translations" />
    },
  }
})

vi.mock("../note-suggestion", () => ({
  HubNoteSuggestion: ({ shown }: { shown: boolean }) => (
    <div data-testid="note-suggestion" data-shown={shown} />
  ),
}))

vi.mock("@/components/custom-action/save-to-notebase-dialog-host", () => ({
  SaveToNotebaseDialogHost: () => <div data-testid="save-dialog-host" />,
}))

vi.mock("../action-results", async () => {
  const { useEffect } = await import("react")
  return {
    ActionResults: () => {
      useEffect(() => {
        mounts.actionResults += 1
      }, [])
      return <div data-testid="action-results" />
    },
  }
})

const INPUT = "The committee postponed the decision."

const RUN: HubActionRun = {
  id: 1,
  actionId: BUILT_IN_DICTIONARY_ACTION_ID,
  actionName: "Dictionary",
  inputText: INPUT,
  selectionText: "committee",
  paragraphsText: INPUT,
  sourceLanguage: "auto",
  targetLanguage: "zh-Hans",
}

function renderResults(run: HubActionRun | null, shown?: boolean) {
  const store = createStore()
  store.set(inputTextAtom, INPUT)
  store.set(hubActionRunAtom, run)
  if (run) store.set(hubResultViewAtom, "action")
  render(
    <Provider store={store}>
      <HubResults shown={shown} />
    </Provider>,
  )
  return store
}

describe("HubResults", () => {
  beforeEach(() => {
    mounts.translations = 0
    mounts.actionResults = 0
  })

  it("shows the translations alone until an action runs", () => {
    renderResults(null)

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(screen.getByTestId("translations")).toBeVisible()
    expect(screen.getByTestId("note-suggestion")).toBeVisible()
    expect(screen.queryByTestId("action-results")).not.toBeInTheDocument()
  })

  // Save on an action card or on the suggestion card only sets the dialog's atom when it needs
  // a dialog, so without the host the press does nothing.
  it("hosts the dialogs that Save opens", () => {
    renderResults(RUN)

    expect(screen.getByTestId("save-dialog-host")).toBeInTheDocument()
  })

  // A card that mounts anew sends its request again.
  it("keeps both results mounted while the tabs switch between them", () => {
    renderResults(RUN)
    expect(screen.getByTestId("action-results")).toBeVisible()
    expect(screen.getByTestId("translations")).not.toBeVisible()

    fireEvent.click(screen.getByRole("tab", { name: i18n.t("translationHub.translationTab") }))

    expect(screen.getByTestId("translations")).toBeVisible()
    expect(screen.getByTestId("action-results")).not.toBeVisible()

    fireEvent.click(screen.getByRole("tab", { name: /dictionary/i }))

    expect(screen.getByTestId("action-results")).toBeVisible()
    expect(mounts).toEqual({ translations: 1, actionResults: 1 })
  })

  // Deleted while its results show, say on the options page its Customize button opens.
  it("names the action's tab after the action as it ran, once the action is gone", () => {
    renderResults({ ...RUN, actionId: "3f1c2b7e-deleted-action", actionName: "Phrasal verbs" })

    expect(screen.getByRole("tab", { name: "Phrasal verbs" })).toBeInTheDocument()
  })

  it("tells the suggestion whether it is in sight", () => {
    renderResults(RUN)
    expect(screen.getByTestId("note-suggestion")).toHaveAttribute("data-shown", "false")

    fireEvent.click(screen.getByRole("tab", { name: i18n.t("translationHub.translationTab") }))

    expect(screen.getByTestId("note-suggestion")).toHaveAttribute("data-shown", "true")
  })

  it("tells the suggestion it is out of sight under another side panel tool", () => {
    renderResults(null, false)

    expect(screen.getByTestId("note-suggestion")).toHaveAttribute("data-shown", "false")
  })

  it("drops the action's results once the input reads other text, for good", () => {
    const store = renderResults(RUN)

    act(() => store.set(inputTextAtom, `${INPUT} More.`))

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(screen.queryByTestId("action-results")).not.toBeInTheDocument()
    expect(screen.getByTestId("translations")).toBeVisible()

    // Mounted again, the cards would send their requests again.
    act(() => store.set(inputTextAtom, INPUT))

    expect(screen.queryByTestId("action-results")).not.toBeInTheDocument()
    expect(mounts.actionResults).toBe(1)
  })
})
