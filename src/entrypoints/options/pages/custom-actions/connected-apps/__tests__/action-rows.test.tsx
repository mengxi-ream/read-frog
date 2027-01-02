// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { ActionAnkiSettings, ConnectedAppId } from "@/types/config/connected-apps"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { createDefaultAnkiSettings } from "@/utils/connected-apps/action-settings"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  BUILT_IN_ACTION_IDS,
  BUILT_IN_DICTIONARY_ACTION_ID,
  BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
  BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID,
} from "@/utils/constants/custom-action"
import { findSelectionToolbarAction, patchSelectionToolbarAction } from "@/utils/custom-actions"
import { formatUiList, i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { getSaveToCardId } from "@/utils/navigation"
import { scrollToSectionWhenReady } from "../../../../command-palette/section-scroll"
import {
  customActionEditorTabAtom,
  justEnabledAppAtom,
  saveToCardsOpenAtom,
  selectedCustomActionIdAtom,
} from "../../atoms"
import { ConnectedAppActionRows } from "../action-rows"

vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => any>() }))

vi.mock("../../../../command-palette/section-scroll", () => ({
  scrollToSectionWhenReady: vi.fn<(sectionId: string) => Promise<boolean>>(async () => true),
}))

const t = (key: string, substitutions?: string[]) =>
  (i18n.t as (key: string, substitutions?: string[]) => string)(
    `connectedApps.settings.${key}`,
    substitutions,
  )
const NAMES = {
  deckName: "Read Frog",
  modelName: "Read Frog · Dictionary",
  originFieldName: "Source",
}

function actionOf(config: Config, actionId: string) {
  return findSelectionToolbarAction(config.selectionToolbar, actionId)!
}

/** The Dictionary's own note type, made before the action had its last field. */
function dictionaryWithoutLastField(config: Config): ActionAnkiSettings {
  const dictionary = actionOf(config, BUILT_IN_DICTIONARY_ACTION_ID)
  return createDefaultAnkiSettings({ outputSchema: dictionary.outputSchema.slice(0, -1) }, NAMES)
}

async function renderRows(
  app: ConnectedAppId,
  configure: (config: Config) => void,
  justEnabled?: { app: ConnectedAppId; actionId: string },
) {
  const config: Config = structuredClone(DEFAULT_CONFIG)
  config.connectedApps.anki.connected = true
  configure(config)
  // Stored too: the config atom reads storage again once mounted.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  if (justEnabled) store.set(justEnabledAppAtom, justEnabled)
  const { container } = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Provider store={store}>
        <ConnectedAppActionRows app={app} />
      </Provider>
    </QueryClientProvider>,
  )
  const rowOf = (actionId: string) =>
    container.querySelector<HTMLElement>(`[data-action-id="${actionId}"]`)!
  return { store, config, rowOf }
}

/**
 * Maimemo with `notepads`, making the ones asked for (or refusing with
 * `refusal`). Counts what it made.
 */
function answerMaimemo(
  notepads: Array<{ id: string; title: string; createdAt: string | null }>,
  refusal?: { kind: string; reason: string },
) {
  let made = 0
  vi.mocked(sendMessage).mockImplementation((async (type: string, data: any) => {
    if (type === "listMaimemoNotepads") return { ok: true, notepads }
    if (type === "createMaimemoNotepad") {
      if (refusal) return { ok: false, error: refusal }
      made += 1
      return { ok: true, notepad: { id: `np-${made}`, title: data.notepad.title, createdAt: null } }
    }
    return { ok: false, error: { kind: "unavailable", reason: "not_running" } }
  }) as never)
  return () => made
}

async function openRowMenu(row: HTMLElement) {
  const trigger = within(row).getByRole("button", {
    name: new RegExp(`^${i18n.t("action.moreActions")}`),
  })
  fireEvent.pointerDown(trigger)
  fireEvent.click(trigger)
  return await screen.findByRole("menu")
}

describe("connected app action rows", () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await fakeBrowser.storage.local.clear()
    // Anki tells the fields of its Basic note type; anything else fails.
    vi.mocked(sendMessage).mockImplementation((async (type: string, data: any) =>
      type === "queryConnectedApp" && data?.request?.query === "modelFields"
        ? { ok: true, names: ["Front", "Back"] }
        : { ok: false, error: { kind: "unavailable", reason: "not_running" } }) as never)
  })

  // A link that turned the app on for the action only makes its row stand
  // out: no badge to explain, and no undo beside the row's own switch.
  it("marks the row a link turned on by its background alone", async () => {
    const { rowOf } = await renderRows(
      "anki",
      (config) => {
        config.selectionToolbar.builtInActions.dictionary.anki = createDefaultAnkiSettings(
          actionOf(config, BUILT_IN_DICTIONARY_ACTION_ID),
          NAMES,
        )
      },
      { app: "anki", actionId: BUILT_IN_DICTIONARY_ACTION_ID },
    )
    const row = rowOf(BUILT_IN_DICTIONARY_ACTION_ID)

    expect(row.className).toContain("bg-muted")
    expect(within(row).getByRole("switch")).toBeChecked()
    // Setting the default and adjusting wait in the row's menu.
    expect(within(row).getAllByRole("button")).toHaveLength(1)
    const menu = await openRowMenu(row)
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([t("setDefault"), t("adjustInSaveTo")])
  })

  it("leaves other rows plain", async () => {
    const { rowOf } = await renderRows("anki", () => {})

    expect(rowOf(BUILT_IN_DICTIONARY_ACTION_ID).className).not.toContain("bg-muted")
    expect(screen.getAllByRole("switch")).toHaveLength(BUILT_IN_ACTION_IDS.length)
  })

  it("says which field won't reach Anki, and leaves it out for good from the menu", async () => {
    const { store, rowOf } = await renderRows("anki", (config) => {
      config.selectionToolbar.builtInActions.dictionary.anki = dictionaryWithoutLastField(config)
      config.selectionToolbar.builtInActions.dictionary.saveDestination = "anki"
    })
    const row = rowOf(BUILT_IN_DICTIONARY_ACTION_ID)
    const dictionary = findSelectionToolbarAction(
      store.get(configFieldsAtomMap.selectionToolbar),
      BUILT_IN_DICTIONARY_ACTION_ID,
    )!
    const lastField = dictionary.outputSchema.at(-1)!

    expect(row).toHaveTextContent(t("anki.problemUndecided", [formatUiList([lastField.name])]))
    expect(formatUiList).toHaveBeenCalledWith([lastField.name])
    expect(row).toHaveTextContent(t("defaultBadge"))
    expect(within(row).getByRole("button", { name: t("anki.fixMapping") })).toBeVisible()

    const menu = await openRowMenu(row)
    expect(within(menu).getByRole("menuitem", { name: t("setDefault") })).toHaveAttribute(
      "aria-disabled",
      "true",
    )
    fireEvent.click(within(menu).getByRole("menuitem", { name: t("anki.skipUndecidedOne") }))

    await waitFor(() =>
      expect(
        findSelectionToolbarAction(
          store.get(configFieldsAtomMap.selectionToolbar),
          BUILT_IN_DICTIONARY_ACTION_ID,
        )?.anki?.skippedFieldIds,
      ).toContain(lastField.id),
    )
    await waitFor(() =>
      expect(within(row).queryByRole("button", { name: t("anki.fixMapping") })).toBeNull(),
    )
  })

  it("names the first field nothing goes into, and opens the action's mapping", async () => {
    // The test i18n drops substitutions: the field name is read off the call.
    const translate = vi.spyOn(i18n, "t")
    const { store, rowOf } = await renderRows("anki", (config) => {
      config.selectionToolbar.builtInActions.sentenceAnalysis.anki = {
        enabled: true,
        deckName: "Default",
        modelName: "Basic",
        mappings: [],
      }
    })
    const row = rowOf(BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID)

    await waitFor(() => expect(row).toHaveTextContent(t("anki.problemFirstFieldEmpty", ["Front"])))
    expect(translate).toHaveBeenCalledWith("connectedApps.settings.anki.problemFirstFieldEmpty", [
      "Front",
    ])
    // Leaving every field out would not fix it: the menu doesn't offer it.
    const menu = await openRowMenu(row)
    expect(within(menu).queryByRole("menuitem", { name: t("anki.skipUndecidedMany") })).toBeNull()
    fireEvent.keyDown(menu, { key: "Escape" })

    fireEvent.click(within(row).getByRole("button", { name: t("anki.fixMapping") }))

    await waitFor(() =>
      expect(store.get(selectedCustomActionIdAtom)).toBe(BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID),
    )
    expect(store.get(customActionEditorTabAtom)).toBe("save")
    expect(store.get(saveToCardsOpenAtom).anki).toBe(true)
    await waitFor(() =>
      expect(scrollToSectionWhenReady).toHaveBeenCalledWith(getSaveToCardId("anki")),
    )
  })

  it("says the fields aren't mapped while Anki can't tell the note type's own", async () => {
    vi.mocked(sendMessage).mockResolvedValue({
      ok: false,
      error: { kind: "unavailable", reason: "not_running" },
    })
    const { rowOf } = await renderRows("anki", (config) => {
      config.selectionToolbar.builtInActions.sentenceAnalysis.anki = {
        enabled: true,
        deckName: "Default",
        modelName: "Basic",
        mappings: [],
      }
    })

    await waitFor(() =>
      expect(rowOf(BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID)).toHaveTextContent(
        t("anki.problemNothingMapped"),
      ),
    )
  })

  // The card tells a reader with Anki closed to open it; they come back to
  // the browser window, which only gets focus (the page never went hidden).
  it("asks Anki again when the reader comes back to the window", async () => {
    vi.mocked(sendMessage).mockResolvedValue({
      ok: false,
      error: { kind: "unavailable", reason: "not_running" },
    })
    const { rowOf } = await renderRows("anki", (config) => {
      config.selectionToolbar.builtInActions.sentenceAnalysis.anki = {
        enabled: true,
        deckName: "Default",
        modelName: "Basic",
        mappings: [],
      }
    })
    const row = rowOf(BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID)
    await waitFor(() => expect(row).toHaveTextContent(t("anki.problemNothingMapped")))

    vi.mocked(sendMessage).mockResolvedValue({ ok: true, names: ["Front", "Back"] })
    fireEvent.focus(window)

    await waitFor(() => expect(row).toHaveTextContent(t("anki.problemFirstFieldEmpty", ["Front"])))
  })

  // Renamed or removed in Anki after it was mapped: Anki takes no note with it.
  it("names a field mapped into one the reader's note type no longer has", async () => {
    const translate = vi.spyOn(i18n, "t")
    const { rowOf } = await renderRows("anki", (config) => {
      const [first, second] = actionOf(config, BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID).outputSchema
      config.selectionToolbar.builtInActions.sentenceAnalysis.anki = {
        enabled: true,
        deckName: "Default",
        modelName: "Basic",
        mappings: [
          { fieldId: first!.id, ankiField: "Front" },
          { fieldId: second!.id, ankiField: "Extra" },
        ],
      }
    })
    const row = rowOf(BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID)

    await waitFor(() => expect(row).toHaveTextContent(t("anki.problemFieldMissing", ["Extra"])))
    expect(translate).toHaveBeenCalledWith("connectedApps.settings.anki.problemFieldMissing", [
      "Extra",
    ])
    expect(within(row).getByRole("button", { name: t("anki.fixMapping") })).toBeVisible()
  })

  it("asks in the row for the field that holds the word, then turns Maimemo on with it", async () => {
    answerMaimemo([])
    const { store, config, rowOf } = await renderRows("maimemo", () => {})
    const row = rowOf(BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID)
    const firstField = actionOf(config, BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID).outputSchema[0]!

    fireEvent.click(within(row).getByRole("switch"))

    const picker = await within(row).findByRole("combobox", { name: t("maimemo.pickWordField") })
    expect(row).toHaveTextContent(t("maimemo.problemNoWordField"))
    expect(within(row).getByRole("switch")).toBeChecked()

    fireEvent.click(picker)
    const option = await screen.findByRole("option", { name: firstField.name })
    fireEvent.pointerDown(option, { pointerType: "mouse" })
    fireEvent.click(option)

    await waitFor(() =>
      expect(
        findSelectionToolbarAction(
          store.get(configFieldsAtomMap.selectionToolbar),
          BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
        )?.maimemo,
      ).toMatchObject({ enabled: true, wordFieldId: firstField.id, notepadId: "np-1" }),
    )
    await waitFor(() => expect(within(row).queryByRole("combobox")).toBeNull())
  })

  it("does not offer a list of words as the field that holds the word", async () => {
    answerMaimemo([])
    const { config, rowOf } = await renderRows("maimemo", () => {})
    const row = rowOf(BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID)
    const fields = actionOf(config, BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID).outputSchema

    fireEvent.click(within(row).getByRole("switch"))
    fireEvent.click(await within(row).findByRole("combobox", { name: t("maimemo.pickWordField") }))

    const options = await screen.findAllByRole("option")
    expect(options.map((option) => option.textContent)).toEqual(
      fields.slice(0, 3).map((field) => field.name),
    )
    expect(fields[3]!.id).toBe("default-sentence-analysis-words")
  })

  it("shows a row a link turned on as off once Maimemo is turned off elsewhere", async () => {
    const { store, rowOf } = await renderRows(
      "maimemo",
      (config) => {
        config.selectionToolbar.builtInActions.dictionary.maimemo = {
          enabled: true,
          notepadId: "np-1",
          notepadTitle: "Read Frog",
        }
      },
      { app: "maimemo", actionId: BUILT_IN_DICTIONARY_ACTION_ID },
    )
    const row = rowOf(BUILT_IN_DICTIONARY_ACTION_ID)
    expect(within(row).getByRole("switch")).toBeChecked()

    // In the Dictionary's "Save to" tab, say.
    const toolbar = store.get(configFieldsAtomMap.selectionToolbar)
    await act(async () => {
      await store.set(
        configFieldsAtomMap.selectionToolbar,
        patchSelectionToolbarAction(toolbar, BUILT_IN_DICTIONARY_ACTION_ID, {
          maimemo: { ...toolbar.builtInActions.dictionary.maimemo!, enabled: false },
        }),
      )
    })

    await waitFor(() => expect(within(row).getByRole("switch")).not.toBeChecked())
    expect(row).not.toHaveTextContent(t("maimemo.problemNoWordField"))
    expect(within(row).queryByRole("combobox")).toBeNull()
  })

  it("asks again when the field Maimemo took the word from is gone", async () => {
    const { rowOf } = await renderRows("maimemo", (config) => {
      config.selectionToolbar.builtInActions.sentenceAnalysis.maimemo = {
        enabled: true,
        notepadTitle: "Read Frog",
        wordFieldId: "a-field-since-removed",
      }
    })
    const row = rowOf(BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID)

    expect(row).toHaveTextContent(t("maimemo.problemNoWordField"))
    expect(within(row).getByRole("combobox", { name: t("maimemo.pickWordField") })).toBeVisible()
  })

  describe("turning Maimemo on for an action", () => {
    const maimemoOf = (store: ReturnType<typeof createStore>, actionId: string) =>
      findSelectionToolbarAction(store.get(configFieldsAtomMap.selectionToolbar), actionId)?.maimemo

    /** Sentence analysis, turned on before with a word field picked, and off now. */
    const sentenceAnalysisTurnedOff = (config: Config, notepadId?: string) => {
      const wordField = actionOf(config, BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID).outputSchema[0]!
      config.selectionToolbar.builtInActions.sentenceAnalysis.maimemo = {
        enabled: false,
        ...(notepadId && { notepadId }),
        notepadTitle: "Old title",
        wordFieldId: wordField.id,
      }
    }

    it("makes one notepad for two actions turned on one right after the other", async () => {
      const made = answerMaimemo([])
      const { store, rowOf } = await renderRows("maimemo", (config) =>
        sentenceAnalysisTurnedOff(config),
      )

      fireEvent.click(within(rowOf(BUILT_IN_DICTIONARY_ACTION_ID)).getByRole("switch"))
      fireEvent.click(within(rowOf(BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID)).getByRole("switch"))

      await waitFor(() =>
        expect(maimemoOf(store, BUILT_IN_DICTIONARY_ACTION_ID)?.notepadId).toBe("np-1"),
      )
      await waitFor(() =>
        expect(maimemoOf(store, BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID)).toMatchObject({
          enabled: true,
          notepadId: "np-1",
        }),
      )
      expect(made()).toBe(1)
    })

    it("turns an action on again with its notepad, without asking Maimemo", async () => {
      answerMaimemo([])
      const { store, rowOf } = await renderRows("maimemo", (config) =>
        sentenceAnalysisTurnedOff(config, "np-old"),
      )

      fireEvent.click(within(rowOf(BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID)).getByRole("switch"))

      await waitFor(() =>
        expect(maimemoOf(store, BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID)).toMatchObject({
          enabled: true,
          notepadId: "np-old",
        }),
      )
      expect(sendMessage).not.toHaveBeenCalledWith("listMaimemoNotepads")
    })

    it("leaves the action off, its settings untouched, when Maimemo can't be reached", async () => {
      const { store, rowOf } = await renderRows("maimemo", () => {})
      const row = rowOf(BUILT_IN_DICTIONARY_ACTION_ID)

      fireEvent.click(within(row).getByRole("switch"))

      await waitFor(() => expect(sendMessage).toHaveBeenCalledWith("listMaimemoNotepads"))
      await waitFor(() => expect(within(row).getByRole("switch")).not.toBeChecked())
      expect(maimemoOf(store, BUILT_IN_DICTIONARY_ACTION_ID)).toBeUndefined()
    })

    // As Maimemo answered an account with one notepad (2026-12-19).
    it("turns it on with no notepad when Maimemo makes no more, for the reader to pick one", async () => {
      answerMaimemo([], { kind: "rejected", reason: "notepad_limit" })
      const { store, rowOf } = await renderRows("maimemo", () => {})
      const row = rowOf(BUILT_IN_DICTIONARY_ACTION_ID)

      fireEvent.click(within(row).getByRole("switch"))

      await waitFor(() =>
        expect(maimemoOf(store, BUILT_IN_DICTIONARY_ACTION_ID)?.enabled).toBe(true),
      )
      expect(maimemoOf(store, BUILT_IN_DICTIONARY_ACTION_ID)?.notepadId).toBeUndefined()
      expect(row).toHaveTextContent(t("maimemo.problemNoNotepad"))
    })
  })
})
