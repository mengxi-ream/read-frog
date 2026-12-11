// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { NoteSuggestionSessionResult } from "../use-note-suggestion"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { i18n } from "@/utils/i18n"

const mocks = vi.hoisted(() => ({
  save: vi.fn<(...args: any[]) => any>(),
  toastAdd: vi.fn<(...args: any[]) => any>(),
  track: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/components/custom-action/use-save-to-notebase", () => ({
  useSaveToNotebase: () => ({ save: mocks.save, isSaving: false }),
}))

vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: mocks.toastAdd },
}))

vi.mock("@/utils/note-suggestion/analytics", () => ({
  trackNoteSuggestionEvent: (...args: any[]) => mocks.track(...args),
}))

const { NoteSuggestionCard } = await import("../note-suggestion-card")

function wrapper(store: ReturnType<typeof createStore>) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <Provider store={store}>{children}</Provider>
  }
}

function createAction(
  overrides: Partial<SelectionToolbarCustomAction> = {},
): SelectionToolbarCustomAction {
  return {
    id: "save-action",
    name: "Dictionary",
    enabled: true,
    icon: "tabler:book-2",
    providerId: "read-frog-ai:gpt-6-luna",
    systemPrompt: "system",
    prompt: "prompt",
    outputSchema: [
      {
        id: "field-term",
        name: "Term",
        type: "string",
        description: "",
      },
      {
        id: "field-definition",
        name: "Definition",
        type: "string",
        description: "",
      },
    ],
    ...overrides,
  }
}

function createSuggestion(
  actionSnapshot: SelectionToolbarCustomAction,
  notes: Array<Record<string, string | number | null>> = [
    { Term: "ephemeral", Definition: "lasting a very short time" },
  ],
): NoteSuggestionSessionResult {
  return {
    sessionKey: "session-1",
    validated: {
      notes,
      summaryFieldName: "Definition",
    },
    actionSnapshot,
    firedAt: 100,
    analyticsProvider: { provider: "openai", backend_kind: "llm" },
  }
}

function createStoreWithAction(action?: SelectionToolbarCustomAction) {
  const store = createStore()
  const config = structuredClone(DEFAULT_CONFIG)
  config.selectionToolbar.customActions = action ? [action] : []
  config.selectionToolbar.noteSuggestion.actionId = action?.id ?? "default-dictionary"
  store.set(configAtom, config)
  return store
}

const PAGE_ORIGIN = {
  kind: "webpage",
  url: "https://example.com/article",
  title: "An article",
} as const

function renderCard(
  store: ReturnType<typeof createStore>,
  actionSnapshot: SelectionToolbarCustomAction,
  notes?: Array<Record<string, string | number | null>>,
) {
  return render(
    <NoteSuggestionCard
      suggestion={createSuggestion(actionSnapshot, notes)}
      markShownOnce={() => false}
      noteOrigin={PAGE_ORIGIN}
    />,
    { wrapper: wrapper(store) },
  )
}

function clickSave() {
  fireEvent.click(screen.getByRole("button", { name: i18n.t("noteSuggestion.save") }))
}

describe("NoteSuggestionCard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.save.mockResolvedValue("saved")
  })

  it("saves through the same action after it is disabled", async () => {
    const snapshot = createAction({ enabled: true })
    const liveAction = createAction({ enabled: false })
    const store = createStoreWithAction(liveAction)
    renderCard(store, snapshot)

    clickSave()

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save).toHaveBeenCalledWith({
      action: liveAction,
      results: [{ Term: "ephemeral", Definition: "lasting a very short time" }],
      editedNoteCount: 0,
      analyticsSource: "note_suggestion",
      origin: PAGE_ORIGIN,
    })
    expect(mocks.toastAdd).not.toHaveBeenCalled()
  })

  // Accepting is the click; note_save reports whether the notes arrived, so a
  // login round trip no longer counts as an acceptance only some of the time.
  it.each(["saved", "dialog_opened", "failed"] as const)(
    "records the acceptance on click even when the save ends %s",
    async (outcome) => {
      mocks.save.mockResolvedValueOnce(outcome)
      const action = createAction()
      renderCard(createStoreWithAction(action), action)

      clickSave()

      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
      expect(mocks.track).toHaveBeenCalledWith(
        expect.objectContaining({ action_id: "suggestion_accepted", action_name: action.name }),
      )
    },
  )

  it("records one acceptance per suggestion when a failed save is retried", async () => {
    mocks.save.mockResolvedValueOnce("failed").mockResolvedValueOnce("saved")
    const action = createAction()
    const store = createStoreWithAction(action)
    // The config reloads from storage before the retry; keep the action there.
    await storage.setItem("local:config", store.get(configAtom))
    renderCard(store, action)

    clickSave()
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    clickSave()
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))

    const acceptances = mocks.track.mock.calls.filter(
      ([event]) => event.action_id === "suggestion_accepted",
    )
    expect(acceptances).toHaveLength(1)
  })

  it("records no acceptance for a stale suggestion", async () => {
    renderCard(createStoreWithAction(), createAction())

    clickSave()

    await waitFor(() => expect(mocks.toastAdd).toHaveBeenCalledTimes(1))
    expect(mocks.track).not.toHaveBeenCalledWith(
      expect.objectContaining({ action_id: "suggestion_accepted" }),
    )
  })

  it("selects every suggested note by default and saves only the checked notes", async () => {
    const action = createAction()
    const store = createStoreWithAction(action)
    renderCard(store, action, [
      { Term: "ephemeral", Definition: "lasting a very short time" },
      { Term: "transient", Definition: "not permanent" },
    ])

    const checkboxes = screen.getAllByRole("checkbox")
    expect(checkboxes).toHaveLength(2)
    expect(checkboxes[0]).toBeChecked()
    expect(checkboxes[1]).toBeChecked()
    expect(checkboxes[0]?.closest('[data-slot="field-label"]')?.firstElementChild).toHaveAttribute(
      "data-slot",
      "field",
    )

    fireEvent.click(screen.getByRole("checkbox", { name: /transient/ }))
    clickSave()

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save.mock.calls[0]?.[0]?.results).toEqual([
      { Term: "ephemeral", Definition: "lasting a very short time" },
    ])
  })

  it("disables saving when every suggested note is unchecked", () => {
    const action = createAction()
    const store = createStoreWithAction(action)
    renderCard(store, action)

    fireEvent.click(screen.getByRole("checkbox", { name: /ephemeral/ }))

    const saveButton = screen.getByRole("button", { name: i18n.t("noteSuggestion.save") })
    expect(saveButton).toBeDisabled()
    fireEvent.click(saveButton)
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it("marks the suggestion stale when its action was deleted", async () => {
    const snapshot = createAction()
    const store = createStoreWithAction()
    renderCard(store, snapshot)

    clickSave()

    await waitFor(() =>
      expect(mocks.toastAdd).toHaveBeenCalledWith({
        type: "error",
        title: i18n.t("noteSuggestion.staleSuggestion"),
      }),
    )
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it("marks the suggestion stale when the action schema changed", async () => {
    const snapshot = createAction()
    const liveAction = createAction({
      outputSchema: [
        {
          id: "field-word",
          name: "Word",
          type: "string",
          description: "",
        },
      ],
    })
    const store = createStoreWithAction(liveAction)
    renderCard(store, snapshot)

    clickSave()

    await waitFor(() => expect(mocks.toastAdd).toHaveBeenCalledTimes(1))
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it("uses the live action when identity, provider, and connection changed but schema did not", async () => {
    const snapshot = createAction()
    const liveAction = createAction({
      name: "Live Dictionary",
      providerId: "new-provider",
      notebaseConnection: {
        notebaseId: "notebase-live",
        notebaseNameSnapshot: "Live Notes",
        connectedAccount: {
          id: "account-live",
          name: "Reader",
          email: "reader@example.com",
          image: null,
        },
        mappings: [
          {
            id: "mapping-live",
            localFieldId: "field-term",
            notebaseColumnId: "column-live",
            notebaseColumnNameSnapshot: "Term",
          },
        ],
      },
    })
    const store = createStoreWithAction(liveAction)
    renderCard(store, snapshot)

    clickSave()

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save.mock.calls[0]?.[0]?.action).toEqual(liveAction)
    expect(mocks.toastAdd).not.toHaveBeenCalled()
  })

  describe("editing a note before saving", () => {
    function createSentenceAction() {
      return createAction({
        outputSchema: [
          { id: "field-term", name: "Term", type: "string", description: "" },
          { id: "field-definition", name: "Definition", type: "string", description: "" },
          { id: "field-sentence", name: "Sentence", type: "string", description: "" },
          {
            id: "field-term-in-sentence",
            name: "Term in Sentence",
            type: "string",
            description: "",
          },
        ],
      })
    }
    const note = {
      Term: "桜",
      Definition: "cherry blossom",
      Sentence: "【桜】が咲いた。",
      "Term in Sentence": '[{"text":"桜"}]',
    }

    function openEditor(index = 0) {
      fireEvent.click(screen.getAllByRole("button", { name: i18n.t("noteEdit.edit") })[index]!)
    }

    function textbox(label: string) {
      return screen.getByRole<HTMLTextAreaElement>("textbox", { name: label })
    }

    it("saves the note as the reader fixed it", async () => {
      const action = createSentenceAction()
      renderCard(createStoreWithAction(action), action, [note])

      openEditor()
      fireEvent.change(textbox("Sentence"), { target: { value: "桜が咲いた。" } })
      clickSave()

      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
      expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({
        results: [{ ...note, Sentence: "桜が咲いた。" }],
        editedNoteCount: 1,
      })
    })

    it("saves on Enter in a field", async () => {
      const action = createSentenceAction()
      renderCard(createStoreWithAction(action), action, [note])

      openEditor()
      fireEvent.change(textbox("Sentence"), { target: { value: "桜が咲いた。" } })
      fireEvent.keyDown(textbox("Sentence"), { key: "Enter" })

      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
      expect(mocks.save.mock.calls[0]?.[0]?.results).toEqual([
        { ...note, Sentence: "桜が咲いた。" },
      ])
    })

    it("offers the text fields and keeps the card's data out of the editor", () => {
      const action = createSentenceAction()
      renderCard(createStoreWithAction(action), action, [note])

      openEditor()

      expect(screen.getAllByRole("textbox")).toHaveLength(3)
      expect(screen.queryByRole("textbox", { name: "Term in Sentence" })).not.toBeInTheDocument()
    })

    it("shows the edit in the note's row", () => {
      const action = createSentenceAction()
      renderCard(createStoreWithAction(action), action, [note])

      openEditor()
      fireEvent.change(textbox("Term"), { target: { value: "さくら" } })

      expect(screen.getByRole("checkbox", { name: /さくら/ })).toBeInTheDocument()
    })

    it("checks a note the reader opens to edit", () => {
      const action = createSentenceAction()
      renderCard(createStoreWithAction(action), action, [note])

      fireEvent.click(screen.getByRole("checkbox", { name: /桜/ }))
      expect(screen.getByRole("checkbox", { name: /桜/ })).not.toBeChecked()
      openEditor()

      expect(screen.getByRole("checkbox", { name: /桜/ })).toBeChecked()
    })

    it("puts the answer back on Escape and closes the editor", async () => {
      const action = createSentenceAction()
      renderCard(createStoreWithAction(action), action, [note])

      openEditor()
      fireEvent.change(textbox("Sentence"), { target: { value: "edited" } })
      fireEvent.keyDown(textbox("Sentence"), { key: "Escape" })
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
      clickSave()

      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
      expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({ results: [note], editedNoteCount: 0 })
    })

    it("keeps the edits when the editor is closed with its button", async () => {
      const action = createSentenceAction()
      renderCard(createStoreWithAction(action), action, [note])

      openEditor()
      fireEvent.change(textbox("Sentence"), { target: { value: "桜が咲いた。" } })
      openEditor()
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
      clickSave()

      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
      expect(mocks.save.mock.calls[0]?.[0]?.results).toEqual([
        { ...note, Sentence: "桜が咲いた。" },
      ])
    })

    it("offers only the fields the connected Notebase saves, under its column names", () => {
      const action = createSentenceAction()
      action.notebaseConnection = {
        notebaseId: "notebase",
        notebaseNameSnapshot: "Japanese",
        connectedAccount: { id: "account", name: "Reader", email: "reader@example.com" },
        mappings: [
          {
            id: "m-term",
            localFieldId: "field-term",
            notebaseColumnId: "c-term",
            notebaseColumnNameSnapshot: "単語",
          },
          {
            id: "m-sentence",
            localFieldId: "field-sentence",
            notebaseColumnId: "c-sentence",
            notebaseColumnNameSnapshot: "例文",
          },
        ],
      }
      renderCard(createStoreWithAction(action), action, [note])

      openEditor()

      expect(textbox("単語").value).toBe("桜")
      expect(textbox("例文").value).toBe("【桜】が咲いた。")
      expect(screen.getAllByRole("textbox")).toHaveLength(2)
    })

    it("cannot save while a number field holds something else", () => {
      const action = createAction({
        outputSchema: [
          { id: "field-term", name: "Term", type: "string", description: "" },
          { id: "field-level", name: "Level", type: "number", description: "" },
        ],
      })
      renderCard(createStoreWithAction(action), action, [{ Term: "桜", Level: 2 }])

      openEditor()
      fireEvent.change(textbox("Level"), { target: { value: "hard" } })

      expect(screen.getByRole("button", { name: i18n.t("noteSuggestion.save") })).toBeDisabled()
      expect(textbox("Level")).toHaveAttribute("aria-invalid", "true")
    })
  })

  it("preserves the selected action when toggling Note suggestion", async () => {
    const action = createAction()
    const store = createStoreWithAction(action)
    await storage.setItem("local:config", store.get(configAtom))
    renderCard(store, action)

    fireEvent.click(screen.getByRole("switch"))

    const expectedNoteSuggestion = {
      enabled: false,
      actionId: action.id,
      providerId: DEFAULT_CONFIG.selectionToolbar.noteSuggestion.providerId,
    }
    await waitFor(() => {
      expect(store.get(configAtom).selectionToolbar.noteSuggestion).toEqual(expectedNoteSuggestion)
    })
    await waitFor(async () => {
      expect(
        (await storage.getItem<Config>("local:config"))?.selectionToolbar.noteSuggestion,
      ).toEqual(expectedNoteSuggestion)
    })
    await storage.removeItem("local:config")
  })
})
