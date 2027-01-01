// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { NoteSuggestionSessionResult } from "../use-note-suggestion"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { storage } from "#imports"
import { maimemoConnectedStub } from "@/hooks/__tests__/use-maimemo-connected-stub"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { i18n } from "@/utils/i18n"

const mocks = vi.hoisted(() => ({
  save: vi.fn<(...args: any[]) => any>(),
  sendMessage: vi.fn<(...args: any[]) => any>(),
  toastAdd: vi.fn<(...args: any[]) => any>(),
  track: vi.fn<(...args: any[]) => any>(),
}))

vi.mock(
  "@/hooks/use-maimemo-connected",
  () => import("@/hooks/__tests__/use-maimemo-connected-stub"),
)

vi.mock("@/components/custom-action/use-save-to-notebase", () => ({
  useSaveToNotebase: () => ({ save: mocks.save, isSaving: false }),
}))

vi.mock("@/utils/message", () => ({
  sendMessage: (...args: any[]) => mocks.sendMessage(...args),
}))

vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: mocks.toastAdd, close: vi.fn<(...args: any[]) => any>() },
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
      feature="selectionToolbar.translate.noteSuggestion"
      surface={ANALYTICS_SURFACE.SELECTION_TOOLBAR}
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

  it("saves to the action's default app, and says so", async () => {
    mocks.sendMessage.mockImplementation(async (type: string) =>
      type === "saveToConnectedApp" ? { ok: true, saved: 1, duplicates: 0 } : undefined,
    )
    const action = createAction({
      saveDestination: "anki",
      anki: {
        enabled: true,
        deckName: "Read Frog",
        modelName: "Basic",
        mappings: [
          { fieldId: "field-term", ankiField: "Front" },
          { fieldId: "field-definition", ankiField: "Back" },
        ],
      },
    })
    const store = createStoreWithAction(action)
    const config = store.get(configAtom)
    store.set(configAtom, {
      ...config,
      connectedApps: {
        ...config.connectedApps,
        anki: { ...config.connectedApps.anki, connected: true },
      },
    })
    await storage.setItem("local:config", store.get(configAtom))
    renderCard(store, action)

    expect(screen.getByText(i18n.t("noteSuggestion.description.anki"))).toBeInTheDocument()
    clickSave()

    await waitFor(() =>
      expect(mocks.sendMessage).toHaveBeenCalledWith("saveToConnectedApp", {
        payload: expect.objectContaining({
          app: "anki",
          deckName: "Read Frog",
          notes: [{ fields: { Front: "ephemeral", Back: "lasting a very short time" } }],
        }),
      }),
    )
    expect(
      await screen.findByRole("button", { name: i18n.t("noteSuggestion.savedTo.anki") }),
    ).toBeDisabled()
    expect(mocks.save).not.toHaveBeenCalled()
  })

  // The hub shows the same card: Save goes to the action's default app there too, and the save
  // counts as the hub's.
  it("saves to the action's default app from the translation hub", async () => {
    mocks.sendMessage.mockImplementation(async (type: string) =>
      type === "saveToConnectedApp" ? { ok: true, saved: 1, duplicates: 0 } : undefined,
    )
    const action = createAction({
      saveDestination: "anki",
      anki: {
        enabled: true,
        deckName: "Read Frog",
        modelName: "Basic",
        mappings: [
          { fieldId: "field-term", ankiField: "Front" },
          { fieldId: "field-definition", ankiField: "Back" },
        ],
      },
    })
    const store = createStoreWithAction(action)
    const config = store.get(configAtom)
    store.set(configAtom, {
      ...config,
      connectedApps: {
        ...config.connectedApps,
        anki: { ...config.connectedApps.anki, connected: true },
      },
    })
    await storage.setItem("local:config", store.get(configAtom))
    render(
      <NoteSuggestionCard
        suggestion={createSuggestion(action)}
        markShownOnce={() => false}
        noteOrigin={null}
        feature="translationHub.noteSuggestion"
        surface={ANALYTICS_SURFACE.TRANSLATION_HUB}
      />,
      { wrapper: wrapper(store) },
    )

    expect(screen.getByText(i18n.t("noteSuggestion.description.anki"))).toBeInTheDocument()
    clickSave()

    expect(
      await screen.findByRole("button", { name: i18n.t("noteSuggestion.savedTo.anki") }),
    ).toBeDisabled()
    expect(mocks.sendMessage).toHaveBeenCalledWith("saveToConnectedApp", {
      payload: expect.objectContaining({
        app: "anki",
        notes: [{ fields: { Front: "ephemeral", Back: "lasting a very short time" } }],
      }),
    })
    expect(mocks.sendMessage).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      expect.objectContaining({
        feature: "note_save",
        action_id: "save_completed",
        surface: ANALYTICS_SURFACE.TRANSLATION_HUB,
        save_source: "note_suggestion",
        destination: "anki",
      }),
    )
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it("shows the notes saved when a failed app save goes to the Notebase instead", async () => {
    mocks.sendMessage.mockImplementation(async (type: string) =>
      type === "saveToConnectedApp"
        ? { ok: false, error: { kind: "unavailable", reason: "not_running" } }
        : undefined,
    )
    const action = createAction({
      saveDestination: "anki",
      anki: {
        enabled: true,
        deckName: "Read Frog",
        modelName: "Basic",
        mappings: [{ fieldId: "field-term", ankiField: "Front" }],
      },
    })
    const store = createStoreWithAction(action)
    const config = store.get(configAtom)
    store.set(configAtom, {
      ...config,
      connectedApps: {
        ...config.connectedApps,
        anki: { ...config.connectedApps.anki, connected: true },
      },
    })
    await storage.setItem("local:config", store.get(configAtom))
    renderCard(store, action)

    clickSave()
    await waitFor(() =>
      expect(mocks.toastAdd).toHaveBeenCalledWith(
        expect.objectContaining({ title: "connectedApps.toast.anki.unavailable" }),
      ),
    )
    expect(screen.getByRole("button", { name: i18n.t("noteSuggestion.save") })).toBeEnabled()
    const failure = mocks.toastAdd.mock.calls.at(-1)?.[0] as {
      data: { secondaryActions: Array<{ children: string; onClick: () => void }> }
    }
    failure.data.secondaryActions
      .find((button) => button.children === "connectedApps.toast.saveToNotebaseInstead")!
      .onClick()

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save).toHaveBeenCalledWith({
      action,
      results: [{ Term: "ephemeral", Definition: "lasting a very short time" }],
      analyticsSource: "note_suggestion",
      surface: ANALYTICS_SURFACE.SELECTION_TOOLBAR,
      origin: PAGE_ORIGIN,
    })
    expect(
      await screen.findByRole("button", { name: i18n.t("noteSuggestion.savedTo.notebase") }),
    ).toBeDisabled()
  })

  it("says which notes didn't go into Anki, and saves only those to the Notebase", async () => {
    mocks.sendMessage.mockImplementation(async (type: string) =>
      type === "saveToConnectedApp"
        ? {
            ok: true,
            saved: 1,
            duplicates: 0,
            notSaved: {
              noteIndexes: [1],
              error: { kind: "rejected", reason: "empty_field", fieldName: "Front" },
            },
          }
        : undefined,
    )
    const action = createAction({
      saveDestination: "anki",
      anki: {
        enabled: true,
        deckName: "Read Frog",
        modelName: "Basic",
        mappings: [{ fieldId: "field-term", ankiField: "Front" }],
      },
    })
    const store = createStoreWithAction(action)
    const config = store.get(configAtom)
    store.set(configAtom, {
      ...config,
      connectedApps: {
        ...config.connectedApps,
        anki: { ...config.connectedApps.anki, connected: true },
      },
    })
    await storage.setItem("local:config", store.get(configAtom))
    const notes = [
      { Term: "ephemeral", Definition: "lasting a very short time" },
      { Term: "", Definition: "no term" },
    ]
    const translate = vi.spyOn(i18n, "t")
    renderCard(store, action, notes)

    clickSave()
    await waitFor(() =>
      expect(mocks.toastAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "warning",
          title: "connectedApps.toast.anki.partlySaved",
          description: "connectedApps.toast.anki.emptyFieldDescription",
        }),
      ),
    )
    expect(translate).toHaveBeenCalledWith("connectedApps.toast.anki.partlySaved", ["1"])
    // The rest went in: the card says saved, and the toast offers the Notebase for the one left.
    expect(
      await screen.findByRole("button", { name: i18n.t("noteSuggestion.savedTo.anki") }),
    ).toBeDisabled()
    const partial = mocks.toastAdd.mock.calls.at(-1)?.[0] as {
      actionProps: { children: string; onClick: () => void }
      data?: unknown
    }
    expect(partial.actionProps.children).toBe("connectedApps.toast.saveToNotebaseInstead")
    expect(partial.data).toBeUndefined()
    partial.actionProps.onClick()

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ results: [{ Term: "", Definition: "no term" }] }),
    )
    expect(
      screen.getByRole("button", { name: i18n.t("noteSuggestion.savedTo.anki") }),
    ).toBeDisabled()
  })

  // The words are the answer's own: each once and as it was sent, however many notes hold it.
  it("names the words Maimemo's dictionary lacks, and counts the notes that hold them", async () => {
    maimemoConnectedStub.connected = true
    onTestFinished(() => {
      maimemoConnectedStub.connected = false
    })
    mocks.sendMessage.mockImplementation(async (type: string) =>
      type === "saveToConnectedApp"
        ? {
            ok: true,
            saved: 1,
            duplicates: 0,
            // By place among the words sent: ["Qwzx", "cite", "qwzx", "zzyx"].
            notSaved: {
              noteIndexes: [0, 2, 3],
              words: ["Qwzx", "qwzx", "zzyx"],
              error: { kind: "rejected", reason: "unknown_word", word: "Qwzx" },
            },
          }
        : undefined,
    )
    const action = createAction({
      saveDestination: "maimemo",
      maimemo: {
        enabled: true,
        notepadId: "np1",
        notepadTitle: "Read Frog",
        wordFieldId: "field-term",
      },
    })
    const store = createStoreWithAction(action)
    await storage.setItem("local:config", store.get(configAtom))
    const notes = [
      { Term: "Qwzx", Definition: "a word it lacks" },
      { Term: "cite", Definition: "to quote" },
      { Term: "", Definition: "no term" },
      { Term: " Qwzx ", Definition: "the first one again" },
      { Term: "qwzx", Definition: "another, but for its capital" },
      { Term: "zzyx", Definition: "a third" },
    ]
    const translate = vi.spyOn(i18n, "t")
    renderCard(store, action, notes)

    clickSave()
    await waitFor(() =>
      expect(mocks.toastAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "warning",
          title: "connectedApps.toast.maimemo.partlySaved",
          description: "connectedApps.toast.maimemo.unknownWord",
        }),
      ),
    )
    expect(mocks.sendMessage).toHaveBeenCalledWith("saveToConnectedApp", {
      payload: { app: "maimemo", notepadId: "np1", words: ["Qwzx", "cite", "qwzx", "zzyx"] },
    })
    // Four notes hold the three words.
    expect(translate).toHaveBeenCalledWith("connectedApps.toast.maimemo.partlySaved", ["4"])
    expect(translate).toHaveBeenCalledWith("connectedApps.toast.maimemo.unknownWord", [
      "Qwzx, qwzx, zzyx",
    ])
  })

  // The hub passes one that says no while the card is out of sight, and a new one once it is in
  // sight.
  it("counts itself shown when markShownOnce agrees, asking again when it changes", () => {
    const action = createAction()
    const store = createStoreWithAction(action)
    const suggestion = createSuggestion(action)
    const card = (markShownOnce: (sessionKey: string) => boolean) => (
      <NoteSuggestionCard
        suggestion={suggestion}
        markShownOnce={markShownOnce}
        noteOrigin={null}
        feature="translationHub.noteSuggestion"
        surface={ANALYTICS_SURFACE.TRANSLATION_HUB}
      />
    )
    const shown = expect.objectContaining({ action_id: "suggestion_shown" })
    const { rerender } = render(
      card(() => false),
      { wrapper: wrapper(store) },
    )

    expect(mocks.track).not.toHaveBeenCalledWith(shown)

    rerender(card(() => true))

    expect(mocks.track).toHaveBeenCalledWith(shown)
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
      analyticsSource: "note_suggestion",
      surface: ANALYTICS_SURFACE.SELECTION_TOOLBAR,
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
