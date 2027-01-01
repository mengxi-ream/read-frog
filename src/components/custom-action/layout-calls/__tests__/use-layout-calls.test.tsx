// @vitest-environment jsdom
import type { LayoutCall } from "@read-frog/layout-engine/contract"
import type { LayoutCallTrigger } from "@read-frog/layout-engine/dom"
import type { ReactNode } from "react"
import type { SaveNoteRequest, SaveNoteResult } from "../../use-save-note"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { ChatActionVersion } from "@/utils/chat/action-version"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configAtom } from "@/utils/atoms/config"
import { toActionDefinition } from "@/utils/chat/action-version"
import { withVersionSaved } from "@/utils/chat/action-version-save"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { getBuiltInDictionaryAction, patchSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { layoutQueries } from "@/utils/layout-calls/queries"
import { orpc } from "@/utils/orpc/client"
import { saveToNotebaseDialogAtom } from "../../save-to-notebase-dialog-atom"
import { useLayoutCalls } from "../use-layout-calls"

const mocks = vi.hoisted(() => ({
  session: { user: { id: "user" } } as { user: { id: string } } | null,
  listNotebases: vi.fn<() => Promise<Array<{ id: string; name: string }>>>(),
  profiles: vi.fn<() => Promise<{ profiles: unknown[] }>>(),
  create: vi.fn<(input: unknown, options?: unknown) => Promise<unknown>>(),
  sendMessage: vi.fn<(type: string, data: unknown) => Promise<unknown>>(),
  saveNotes: vi.fn<(request: SaveNoteRequest) => Promise<SaveNoteResult>>(),
  notices: {
    signInToSave: vi.fn<() => void>(),
    notebaseMissing: vi.fn<() => void>(),
    noteLimitReached: vi.fn<() => void>(),
    notebaseFailed: vi.fn<() => void>(),
    appFailed: vi.fn<() => void>(),
    appPartlySaved: vi.fn<() => void>(),
  },
  noticesFor: vi.fn<(actionId: string) => void>(),
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: mocks.session, isPending: false }),
    getSession: async () => ({ data: mocks.session, error: null }),
  },
}))
vi.mock("@/utils/orpc/client", async () => {
  const { LAYOUT_QUERY_ORPC, NOTEBASE_LIST_ORPC } =
    await import("@/utils/layout-calls/__tests__/query-keys")
  return {
    orpc: {
      ...LAYOUT_QUERY_ORPC,
      notebase: {
        list: {
          key: () => NOTEBASE_LIST_ORPC.key(),
          queryKey: (options: Parameters<typeof NOTEBASE_LIST_ORPC.queryKey>[0]) =>
            NOTEBASE_LIST_ORPC.queryKey(options),
          // Under its real key, answered by the test.
          queryOptions: (options: Parameters<typeof NOTEBASE_LIST_ORPC.queryOptions>[0]) => ({
            ...NOTEBASE_LIST_ORPC.queryOptions(options),
            queryFn: mocks.listNotebases,
          }),
        },
      },
    },
    orpcClient: {
      vocab: { profiles: mocks.profiles },
      notebaseRow: { lookup: vi.fn<() => Promise<unknown>>(), create: mocks.create },
    },
  }
})
vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/utils/note-save/analytics", () => ({
  trackNoteSaveRequested: vi.fn<() => void>(),
  trackNoteSaveCompleted: vi.fn<() => void>(),
}))
vi.mock("@/components/connected-app-icon", () => ({
  getSaveDestinationIconUrl: (destination: string) => `icon:${destination}`,
}))
vi.mock("../../use-save-note", () => ({ useSaveNote: () => ({ saveNotes: mocks.saveNotes }) }))
vi.mock("../toasts", () => ({
  createLayoutCallNotices: (actionId: string) => {
    mocks.noticesFor(actionId)
    return mocks.notices
  },
}))

const ACTION: SelectionToolbarCustomAction = {
  id: "words",
  name: "Words",
  enabled: true,
  icon: "tabler:book",
  providerId: "provider",
  systemPrompt: "",
  prompt: "",
  outputSchema: [{ id: "field-word", name: "Word", type: "string", description: "" }],
}
const ORIGIN = { kind: "webpage", url: "https://a.example/post", title: "A post" } as never

const call = (name: string, args: LayoutCall["args"]): LayoutCall => ({ name, args })
const ADD = call("notebase.add", { notebase: "n1", c1: "cite" })
const trigger = (calls: LayoutCall[]): LayoutCallTrigger => ({
  kind: "call",
  calls,
  group: calls,
  picked: false,
  state: "idle",
})

function setup(options: { preview?: boolean; actions?: SelectionToolbarCustomAction[] } = {}) {
  const config: Config = structuredClone(DEFAULT_CONFIG)
  config.selectionToolbar.customActions = options.actions ?? [ACTION]
  const store = createStore()
  store.set(configAtom, config)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const getNoteOrigin = vi.fn<() => never>(() => ORIGIN)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>{children}</Provider>
    </QueryClientProvider>
  )
  const view = renderHook(
    () =>
      useLayoutCalls({
        actionId: "words",
        surface: ANALYTICS_SURFACE.SELECTION_TOOLBAR,
        // A new function every render, as a component passes it.
        getNoteOrigin: () => getNoteOrigin(),
        ...(options.preview && { preview: true }),
      }),
    { wrapper },
  )
  return { ...view, store, config, getNoteOrigin, queryClient }
}

beforeEach(() => {
  mocks.session = { user: { id: "user" } }
  mocks.listNotebases.mockResolvedValue([{ id: "n1", name: "My words" }])
  mocks.profiles.mockResolvedValue({ profiles: [{ lang: "en", level: "B2" }] })
  mocks.create.mockResolvedValue({})
  mocks.saveNotes.mockResolvedValue({ outcome: "saved", destination: "notebase" })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("useLayoutCalls", () => {
  it("stays the same across renders, so a mount does not draw its triggers again", () => {
    const { result, rerender } = setup()
    const first = result.current

    rerender()
    expect(result.current).toBe(first)
    expect(mocks.noticesFor).toHaveBeenCalledExactlyOnceWith("words")
  })

  it("asks for the Notebases only once a layout names one, then labels with the name", async () => {
    const { result } = setup()
    const first = result.current

    expect(first.label?.(trigger([call("maimemo.add", { notepad: "p", word: "w" })]))).toEqual({
      icon: "icon:maimemo",
      text: "layoutCalls.save",
    })
    expect(mocks.listNotebases).not.toHaveBeenCalled()

    expect(first.label?.(trigger([ADD]))).toEqual({
      icon: "icon:notebase",
      text: "layoutCalls.save",
    })
    await waitFor(() => expect(mocks.listNotebases).toHaveBeenCalledTimes(1))
    // The names are in: the triggers are to be labelled again, by a new object.
    await waitFor(() => expect(result.current).not.toBe(first))
    expect(result.current.run).toBe(first.run)
  })

  it("does not ask for the Notebases of a reader who is signed out", async () => {
    mocks.session = null
    const { result } = setup()

    result.current.label?.(trigger([ADD]))
    await Promise.resolve()
    expect(mocks.listNotebases).not.toHaveBeenCalled()
  })

  // The names are one account's. Another that signs in on this page, or
  // nobody, gets none of them: on a card that is open as on the next one.
  it("names no Notebase of the account before once another signs in, or the reader signs out", async () => {
    const { result, rerender } = setup()
    const said = vi.spyOn(i18n, "t")
    const isNamed = () => {
      said.mockClear()
      result.current.label?.({ ...trigger([ADD]), kind: "all" })
      return said.mock.calls.some(([key]) => key === "layoutCalls.namedPlace")
    }
    isNamed()
    await waitFor(() => expect(isNamed()).toBe(true))

    mocks.session = { user: { id: "another" } }
    mocks.listNotebases.mockResolvedValue([{ id: "n9", name: "Their words" }])
    rerender()
    expect(isNamed()).toBe(false)
    await waitFor(() => expect(mocks.listNotebases).toHaveBeenCalledTimes(2))
    expect(isNamed()).toBe(false)

    mocks.session = null
    rerender()
    expect(isNamed()).toBe(false)

    mocks.session = { user: { id: "user" } }
    rerender()
    await waitFor(() => expect(isNamed()).toBe(true))
  })

  // A save elsewhere on the page that made a Notebase says so by the list's
  // own key (use-save-to-notebase.ts), which the names kept per account are under.
  it("asks for the names again when the page says the Notebases changed", async () => {
    const { result, queryClient } = setup()
    result.current.label?.(trigger([ADD]))
    await waitFor(() => expect(mocks.listNotebases).toHaveBeenCalledTimes(1))

    await queryClient.invalidateQueries({ queryKey: orpc.notebase.list.key() })
    expect(mocks.listNotebases).toHaveBeenCalledTimes(2)
  })

  it("saves with the origin the footer has now, and reads through the account's API", async () => {
    const { result, getNoteOrigin } = setup()

    await expect(result.current.run([ADD, call("vocab.profile", { lang: "en" })])).resolves.toEqual(
      [{ ok: true }, { ok: true, value: { level: "B2" } }],
    )
    expect(getNoteOrigin).toHaveBeenCalled()
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
      {
        notebaseId: "n1",
        data: { id: expect.any(String), cells: { c1: "cite" }, origin: ORIGIN },
      },
      expect.anything(),
    )
  })

  // The page's own session is told late of a change made in another tab.
  it("reads for the account that is signed in when the read runs, and nothing signed out", async () => {
    mocks.session = { user: { id: "account-a" } }
    const { result } = setup()
    const profile = call("vocab.profile", { lang: "en" })

    await result.current.run([profile])
    await result.current.run([profile])
    expect(mocks.profiles).toHaveBeenCalledTimes(1)

    mocks.session = { user: { id: "account-b" } }
    mocks.profiles.mockResolvedValue({ profiles: [{ lang: "en", level: "A1" }] })
    await expect(result.current.run([profile])).resolves.toEqual([
      { ok: true, value: { level: "A1" } },
    ])

    mocks.session = null
    await expect(result.current.run([profile])).resolves.toEqual([{ ok: false }])
    expect(mocks.profiles).toHaveBeenCalledTimes(2)
  })

  it("answers a save that opened the dialog once it is closed, with what the dialog saved", async () => {
    const { result, store } = setup()
    mocks.saveNotes.mockImplementation(async () => {
      store.set(saveToNotebaseDialogAtom, { open: true } as never)
      return { outcome: "dialog_opened", destination: "notebase" }
    })
    let answered = false

    const pressed = result.current.run([
      call("action.save", { action: "words", "field-word": "cite" }),
    ])
    void pressed.then(() => (answered = true))
    await waitFor(() => expect(mocks.saveNotes).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(answered).toBe(false)

    layoutQueries.noteSaved("the-new-notebase", mocks.saveNotes.mock.calls[0]![0].rowIds)
    store.set(saveToNotebaseDialogAtom, { open: false })
    await expect(pressed).resolves.toEqual([{ ok: true }])
  })

  it("saves to an app through the background", async () => {
    mocks.sendMessage.mockResolvedValue({ ok: true, saved: 1, duplicates: 0 })
    const { result } = setup()

    await expect(
      result.current.run([call("maimemo.add", { notepad: "pad-1", word: "cite" })]),
    ).resolves.toEqual([{ ok: true }])
    expect(mocks.sendMessage).toHaveBeenCalledExactlyOnceWith("saveToConnectedApp", {
      payload: { app: "maimemo", notepadId: "pad-1", words: ["cite"] },
    })
  })

  it("follows an action as the config has it when the trigger is pressed", async () => {
    const { result, store, config } = setup()
    const save = call("action.save", { action: "words", "field-word": "cite" })

    await expect(result.current.run([save])).resolves.toEqual([{ ok: true }])
    expect(mocks.saveNotes).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ action: ACTION, results: [{ Word: "cite" }], origin: ORIGIN }),
    )

    // Turned off since the card opened: it no longer saves.
    const next: Config = structuredClone(config)
    next.selectionToolbar.customActions = [{ ...ACTION, enabled: false }]
    store.set(configAtom, next)
    await expect(result.current.run([save])).resolves.toEqual([
      { ok: false, error: "layoutCalls.actionMissing" },
    ])
    expect(mocks.saveNotes).toHaveBeenCalledTimes(1)
  })

  // Chat's "Save to toolbar" turns one of Read Frog's own actions off for a
  // copy of it with another id (utils/chat/action-version-save.ts). The layouts
  // that follow the Dictionary name it still, as the template with words does.
  it("still follows Read Frog's own Dictionary once Chat turned it off for a copy of it", async () => {
    const { result, store, config } = setup()
    const dictionary = getBuiltInDictionaryAction(config.selectionToolbar)
    const term = dictionary.outputSchema[0]!
    const notebaseConnection = {
      notebaseId: "n-dictionary",
      notebaseNameSnapshot: "Dictionary words",
      connectedAccount: { id: "user", name: "Reader", email: "reader@example.com", image: null },
      mappings: [
        {
          id: "link",
          localFieldId: term.id,
          notebaseColumnId: "c1",
          notebaseColumnNameSnapshot: "Word",
        },
      ],
    }
    const linked: Config = {
      ...config,
      selectionToolbar: patchSelectionToolbarAction(
        config.selectionToolbar,
        BUILT_IN_DICTIONARY_ACTION_ID,
        { notebaseConnection },
      ),
    }
    const original = getBuiltInDictionaryAction(linked.selectionToolbar)
    const version: ChatActionVersion = {
      id: "v1",
      action: { ...toActionDefinition(original), id: "copy", systemPrompt: "Shorter." },
      from: original,
      replaces: BUILT_IN_DICTIONARY_ACTION_ID,
      providerId: "provider",
      example: { selection: "frog", targetCode: "en", answer: {} },
    }
    const saved: Config = { ...linked, ...withVersionSaved(linked, version, [version]) }
    expect(getBuiltInDictionaryAction(saved.selectionToolbar).enabled).toBe(false)
    act(() => store.set(configAtom, saved))

    const save = call("action.save", { action: BUILT_IN_DICTIONARY_ACTION_ID, [term.id]: "cite" })
    await expect(result.current.run([save])).resolves.toEqual([{ ok: true }])
    expect(mocks.saveNotes).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        action: expect.objectContaining({ id: BUILT_IN_DICTIONARY_ACTION_ID, notebaseConnection }),
        results: [{ [term.name]: "cite" }],
      }),
    )
    // Its trigger still says where: the Notebase the Dictionary is linked to.
    const said = vi.spyOn(i18n, "t")
    result.current.label?.({ ...trigger([save]), kind: "all" })
    expect(said).toHaveBeenCalledWith("layoutCalls.namedPlace", ["Dictionary words"])
  })

  it("answers the preview with sample data, and reaches nothing", async () => {
    mocks.session = null
    const { result } = setup({ preview: true })

    await expect(
      result.current.run([
        call("vocab.profile", { lang: "en" }),
        call("notebase.find", { notebase: "n1", values: ["cite"], show: "c2" }),
      ]),
    ).resolves.toEqual([
      { ok: true, value: { level: "B2" } },
      { ok: true, value: [{ value: "cite", show: "layoutCalls.previewSaved" }] },
    ])
    expect(mocks.profiles).not.toHaveBeenCalled()
    expect(mocks.noticesFor).not.toHaveBeenCalled()
  })
})
