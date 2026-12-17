// @vitest-environment jsdom

import type { ReactNode } from "react"
import type { HubActionRun } from "../atoms"
import { act, renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { createHubActionRequest, getHubActionReadAloudSource, useRunHubAction } from "../action-run"
import {
  hubActionRunAtom,
  inputTextAtom,
  shownHubResultViewAtom,
  sourceLangCodeAtom,
} from "../atoms"
import { useRequestTranslation } from "../use-request-translation"

const INPUT =
  "A first paragraph.\n\nThe committee postponed the decision.\nIt cited concerns.\n\nA last one."

function renderInStore<T>(hook: () => T) {
  const store = createStore()
  store.set(inputTextAtom, INPUT)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )
  return { store, ...renderHook(hook, { wrapper }) }
}

function select(word: string) {
  const start = INPUT.indexOf(word)
  return { value: INPUT, start, end: start + word.length }
}

describe("useRunHubAction", () => {
  it("runs on the selection with the paragraphs it touches, and shows the run", () => {
    const { store, result } = renderInStore(() => useRunHubAction())

    act(() => result.current("default-dictionary", select("committee")))

    expect(store.get(hubActionRunAtom)).toMatchObject({
      id: 1,
      actionId: "default-dictionary",
      actionName: findSelectionToolbarAction(DEFAULT_CONFIG.selectionToolbar, "default-dictionary")!
        .name,
      inputText: INPUT,
      selectionText: "committee",
      paragraphsText: "The committee postponed the decision. It cited concerns.",
    })
    expect(store.get(shownHubResultViewAtom)).toBe("action")
  })

  it("runs nothing on a selection of only whitespace", () => {
    const { store, result } = renderInStore(() => useRunHubAction())

    act(() => result.current("default-dictionary", { value: INPUT, start: 18, end: 20 }))

    expect(store.get(hubActionRunAtom)).toBeNull()
    expect(store.get(shownHubResultViewAtom)).toBe("translation")
  })

  // Brought back with its text, after an undo or when the side panel follows the same selection
  // again, its cards would send every model's request again.
  it("ends the run once the input reads other text, and for good", () => {
    const { store, result } = renderInStore(() => useRunHubAction())
    act(() => result.current("default-dictionary", select("committee")))

    act(() => store.set(inputTextAtom, `${INPUT} More.`))

    expect(store.get(hubActionRunAtom)).toBeNull()
    expect(store.get(shownHubResultViewAtom)).toBe("translation")

    act(() => store.set(inputTextAtom, INPUT))

    expect(store.get(hubActionRunAtom)).toBeNull()
    expect(store.get(shownHubResultViewAtom)).toBe("translation")
  })

  // Its id keys the read-aloud language picked for its selection.
  it("gives a run an id no run before it had, ended ones too", () => {
    const { store, result } = renderInStore(() => useRunHubAction())
    act(() => result.current("default-dictionary", select("committee")))
    act(() => store.set(inputTextAtom, `${INPUT} More.`))
    act(() => store.set(inputTextAtom, INPUT))

    act(() => result.current("default-dictionary", select("committee")))

    const run = store.get(hubActionRunAtom)!
    expect(run.id).toBe(2)
    expect(getHubActionReadAloudSource(run).key).toBe("translation-hub-action:2")
  })

  it("keeps the run when the input is set to the text it ran on", () => {
    const { store, result } = renderInStore(() => useRunHubAction())
    act(() => result.current("default-dictionary", select("committee")))

    act(() => store.set(inputTextAtom, INPUT))

    expect(store.get(hubActionRunAtom)).toMatchObject({ id: 1, inputText: INPUT })
  })

  it("shows the translations again on a new translation, keeping the run", () => {
    const { store, result } = renderInStore(() => ({
      runAction: useRunHubAction(),
      requestTranslation: useRequestTranslation(),
    }))
    act(() => result.current.runAction("default-dictionary", select("committee")))

    act(() => result.current.requestTranslation(INPUT))

    expect(store.get(shownHubResultViewAtom)).toBe("translation")
    expect(store.get(hubActionRunAtom)).not.toBeNull()
  })

  it("reads the selection aloud in the hub's source language", async () => {
    const { store, result } = renderInStore(() => useRunHubAction())
    await act(async () => {
      await store.set(sourceLangCodeAtom, "en")
    })

    act(() => result.current("default-dictionary", select("committee")))

    const run = store.get(hubActionRunAtom)!
    expect(createHubActionRequest(run, "translation_hub").readAloud.origin.language).toBe("en")
  })
})

describe("createHubActionRequest", () => {
  const run: HubActionRun = {
    id: 3,
    actionId: "default-sentence-analysis",
    actionName: "Sentence Analysis",
    inputText: INPUT,
    selectionText: "The committee postponed the decision.",
    paragraphsText: "The committee postponed the decision. It cited concerns.",
    sourceLanguage: "auto",
    targetLanguage: "ja",
  }

  it("gives the input as the page, so the hub never reads its own document", () => {
    expect(createHubActionRequest(run, "translation_hub").page).toEqual({
      kind: "given",
      title: "",
      url: "",
      content: INPUT,
    })
  })

  it("answers in the hub's target language and counts where the hub is", () => {
    const request = createHubActionRequest(run, "side_panel")

    expect(request).toMatchObject({
      actionId: "default-sentence-analysis",
      cleanSelection: "The committee postponed the decision.",
      contextText: run.paragraphsText,
      targetCode: "ja",
      surface: "side_panel",
      noteOrigin: null,
      sessionKey: 3,
      rerunNonce: 0,
    })
  })
})
