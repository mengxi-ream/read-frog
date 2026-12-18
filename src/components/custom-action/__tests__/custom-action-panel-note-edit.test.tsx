// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { CustomActionRequest } from "../atoms"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { i18n } from "@/utils/i18n"
import { DOCUMENT_PAGE_SOURCE } from "@/utils/page-source"
import { customActionRequestAtom } from "../atoms"
import { CustomActionPanel } from "../custom-action-panel"

const ANSWER = {
  Term: "桜",
  Sentence: "【桜】が咲いた。",
  "Term in Sentence": '[{"text":"桜"}]',
}

interface ExecutionMock {
  error: { title: string; description: string } | null
  isRunning: boolean
  result: Record<string, unknown> | null
  thinking: null
}

const mocks = vi.hoisted(() => {
  const execution: ExecutionMock = { error: null, isRunning: false, result: null, thinking: null }
  return {
    save: vi.fn<(...args: any[]) => Promise<string>>(),
    execution,
    saving: { value: false },
  }
})

vi.mock(
  "@/hooks/use-maimemo-connected",
  () => import("@/hooks/__tests__/use-maimemo-connected-stub"),
)

vi.mock("@/components/ui/selection-popover", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/selection-popover")>()
  return {
    ...actual,
    SelectionPopover: {
      ...actual.SelectionPopover,
      Body: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    },
  }
})
vi.mock("@/components/ui/selection-popover/selection-toolbar-footer-content", () => ({
  SelectionToolbarFooterContent: ({
    children,
    onRegenerate,
    regenerateClassName,
  }: {
    children?: ReactNode
    onRegenerate: () => void
    regenerateClassName?: string
  }) => (
    <div>
      {children}
      <button
        type="button"
        data-highlighted={regenerateClassName ? "" : undefined}
        onClick={onRegenerate}
      >
        Regenerate
      </button>
    </div>
  ),
  SelectionToolbarProviderSelect: () => null,
}))
vi.mock("@/components/llm-providers/use-hosted-ai-provider-options", () => ({
  useHostedAiProviderOptions: (_capability: string, providers: unknown[]) => providers,
}))
vi.mock("@/components/llm-providers/use-built-in-ai-models", () => ({
  useBuiltInAiModels: () => ({ models: [], isLive: false }),
}))
vi.mock("../use-custom-action-execution", () => ({
  buildCustomActionExecutionPlan: () => ({ executionContext: {}, error: null }),
  useCustomActionExecution: () => mocks.execution,
  useCustomActionWebPageContext: () => null,
}))
// The card itself is the layout engine's; here it only shows what it was
// given, and its source text's edit controls (tested in source-text-edit).
vi.mock("../custom-action-content", () => ({
  CustomActionContent: ({
    value,
    sourceEdit,
    noteEditor,
  }: {
    value: Record<string, unknown> | null
    sourceEdit: {
      text: string | null
      editing: boolean
      setEditing: (editing: boolean) => void
      setTyped: (text: string) => void
      commit: (text: string) => void
    }
    noteEditor?: ReactNode
  }) => (
    <>
      <output data-testid="source">{sourceEdit.text}</output>
      <output data-testid="source-editing">{String(sourceEdit.editing)}</output>
      <button type="button" onClick={() => sourceEdit.setEditing(true)}>
        edit-source
      </button>
      <button type="button" onClick={() => sourceEdit.setTyped("さくら")}>
        type-source
      </button>
      <button type="button" onClick={() => sourceEdit.commit("さくら")}>
        confirm-source
      </button>
      <output data-testid="card">{JSON.stringify(value)}</output>
      {noteEditor}
    </>
  ),
}))
vi.mock("../use-save-to-notebase", () => ({
  useSaveToNotebase: () => ({
    save: mocks.save,
    isSaving: mocks.saving.value,
    isAuthenticated: true,
    hasCurrentAccount: true,
  }),
}))
vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({ isPending: false, data: { user: { id: "user" } } }),
  },
}))

const action: SelectionToolbarCustomAction = {
  id: "japanese",
  name: "Japanese",
  enabled: true,
  icon: "tabler:book-2",
  providerId: "provider",
  systemPrompt: "",
  prompt: "",
  outputSchema: [
    { id: "term", name: "Term", type: "string", description: "" },
    { id: "sentence", name: "Sentence", type: "string", description: "" },
    { id: "term-in-sentence", name: "Term in Sentence", type: "string", description: "" },
  ],
}

const request: CustomActionRequest = {
  actionId: action.id,
  selectionText: "桜",
  cleanSelection: "桜",
  contextText: "",
  surface: ANALYTICS_SURFACE.SELECTION_TOOLBAR,
  noteOrigin: null,
  page: DOCUMENT_PAGE_SOURCE,
  readAloud: { key: "selection:1", text: "桜", origin: {} },
  sessionKey: 1,
  rerunNonce: 0,
}

async function renderPanel(panelAction: SelectionToolbarCustomAction = action) {
  const config: Config = structuredClone(DEFAULT_CONFIG)
  config.selectionToolbar.customActions = [panelAction]
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  store.set(customActionRequestAtom, request)
  const view = render(
    <Provider store={store}>
      <CustomActionPanel.Root>
        <CustomActionPanel.Body />
        <CustomActionPanel.Footer />
      </CustomActionPanel.Root>
    </Provider>,
  )
  return { ...view, store }
}

function editButton() {
  return screen.queryByRole("button", { name: i18n.t("noteEdit.edit") })
}

function textbox(label: string) {
  return screen.getByRole<HTMLTextAreaElement>("textbox", { name: label })
}

function shownCard() {
  return JSON.parse(screen.getByTestId("card").textContent ?? "null")
}

describe("editing an action's answer before saving it", () => {
  beforeEach(() => {
    mocks.save.mockResolvedValue("saved")
    mocks.saving.value = false
    mocks.execution.error = null
    mocks.execution.isRunning = false
    mocks.execution.result = ANSWER
  })

  afterEach(async () => {
    cleanup()
    vi.clearAllMocks()
    await fakeBrowser.storage.local.clear()
  })

  it("saves the answer as it is with one press", async () => {
    await renderPanel()

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({ results: [ANSWER], editedNoteCount: 0 })
  })

  it("saves what the reader fixed, and shows it on the card", async () => {
    await renderPanel()

    fireEvent.click(editButton()!)
    expect(screen.getByTestId("card")).toBeInTheDocument()
    fireEvent.change(textbox("Sentence"), { target: { value: "桜が咲いた。" } })
    expect(shownCard()).toEqual({ ...ANSWER, Sentence: "桜が咲いた。" })
    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({
      action,
      results: [{ ...ANSWER, Sentence: "桜が咲いた。" }],
      editedNoteCount: 1,
    })
    // Saved: the editor has done its work.
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument())
  })

  it("goes back to the card on Enter, showing the edits, without saving", async () => {
    await renderPanel()

    fireEvent.click(editButton()!)
    fireEvent.change(textbox("Term"), { target: { value: "さくら" } })
    fireEvent.keyDown(textbox("Term"), { key: "Enter" })

    expect(screen.queryByRole("textbox")).toBeNull()
    expect(shownCard()).toEqual({ ...ANSWER, Term: "さくら" })
    expect(mocks.save).not.toHaveBeenCalled()

    // Save is its own press, and takes the edits.
    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save.mock.calls[0]?.[0]?.results).toEqual([{ ...ANSWER, Term: "さくら" }])
  })

  it("stays in the editor on Enter while a field cannot be saved", async () => {
    mocks.execution.result = { ...ANSWER, Difficulty: 2 }
    await renderPanel({
      ...action,
      outputSchema: [
        ...action.outputSchema,
        { id: "difficulty", name: "Difficulty", type: "number", description: "" },
      ],
    })
    fireEvent.click(editButton()!)
    fireEvent.change(textbox("Difficulty"), { target: { value: "hard" } })

    fireEvent.keyDown(textbox("Difficulty"), { key: "Enter" })

    expect(textbox("Difficulty")).toHaveAttribute("aria-invalid", "true")
  })

  it("keeps the editor open after a failed save, to try again", async () => {
    mocks.save.mockResolvedValue("failed")
    await renderPanel()

    fireEvent.click(editButton()!)
    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(textbox("Term")).toBeInTheDocument()
  })

  it("puts the answer back on Escape", async () => {
    await renderPanel()

    fireEvent.click(editButton()!)
    fireEvent.change(textbox("Sentence"), { target: { value: "edited" } })
    fireEvent.keyDown(textbox("Sentence"), { key: "Escape" })

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    expect(shownCard()).toEqual(ANSWER)
  })

  it("offers the fields holding JSON for editing too", async () => {
    await renderPanel()

    fireEvent.click(editButton()!)
    fireEvent.change(textbox("Term in Sentence"), { target: { value: '[{"text":"桜が"}]' } })
    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    expect(mocks.save.mock.calls[0]?.[0]?.results).toEqual([
      { ...ANSWER, "Term in Sentence": '[{"text":"桜が"}]' },
    ])
  })

  it("does not offer the fields holding the selection", async () => {
    // The card shows those from the run; the selection is fixed above it.
    await renderPanel({
      ...action,
      outputSchema: [
        ...action.outputSchema,
        { id: "original", name: "Original", type: "string", description: "", source: "selection" },
      ],
    })

    fireEvent.click(editButton()!)

    expect(textbox("Term")).toBeInTheDocument()
    expect(screen.queryByRole("textbox", { name: "Original" })).toBeNull()
  })

  it("drops an edit Save cannot take when the editor closes", async () => {
    mocks.execution.result = { ...ANSWER, Difficulty: 2 }
    await renderPanel({
      ...action,
      outputSchema: [
        ...action.outputSchema,
        { id: "difficulty", name: "Difficulty", type: "number", description: "" },
      ],
    })
    const saveButton = () => screen.getByRole("button", { name: i18n.t("action.saveToNotebase") })
    fireEvent.click(editButton()!)
    fireEvent.change(textbox("Sentence"), { target: { value: "桜が咲いた。" } })
    fireEvent.change(textbox("Difficulty"), { target: { value: "hard" } })
    expect(saveButton()).toBeDisabled()

    fireEvent.click(editButton()!)

    expect(saveButton()).toBeEnabled()
    fireEvent.click(editButton()!)
    expect(textbox("Difficulty").value).toBe("2")
    expect(textbox("Sentence").value).toBe("桜が咲いた。")
  })

  it("keeps the fields read-only while a save runs", async () => {
    mocks.saving.value = true
    await renderPanel()

    fireEvent.click(editButton()!)

    await waitFor(() => expect(textbox("Sentence")).toHaveAttribute("readonly"))
  })

  it("cannot be edited until the answer is finished", async () => {
    mocks.execution.isRunning = true
    await renderPanel()

    expect(editButton()).not.toBeInTheDocument()
  })

  it("cannot be edited after the run failed", async () => {
    mocks.execution.error = { title: "failed", description: "failed" }
    await renderPanel()

    expect(editButton()).not.toBeInTheDocument()
  })

  it("starts over for a new answer", async () => {
    const { store } = await renderPanel()

    fireEvent.click(editButton()!)
    fireEvent.change(textbox("Sentence"), { target: { value: "edited" } })
    mocks.execution.result = { ...ANSWER, Sentence: "新しい文。" }
    act(() => store.set(customActionRequestAtom, { ...request, rerunNonce: 1 }))

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    expect(shownCard()).toEqual({ ...ANSWER, Sentence: "新しい文。" })
  })
})

describe("fixing the selected text", () => {
  beforeEach(() => {
    mocks.save.mockResolvedValue("saved")
    mocks.saving.value = false
    mocks.execution.error = null
    mocks.execution.isRunning = false
    mocks.execution.result = ANSWER
  })

  afterEach(() => {
    cleanup()
    fakeBrowser.reset()
  })

  function regenerateButton() {
    return screen.getByRole("button", { name: "Regenerate" })
  }

  it("shows a confirmed fix and highlights Regenerate, without running again", async () => {
    const { store } = await renderPanel()

    fireEvent.click(screen.getByRole("button", { name: "edit-source" }))
    expect(screen.getByTestId("source-editing").textContent).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "confirm-source" }))

    expect(screen.getByTestId("source").textContent).toBe("さくら")
    expect(screen.getByTestId("source-editing").textContent).toBe("false")
    expect(regenerateButton()).toHaveAttribute("data-highlighted")
    // The request, what the answer was made from, is as it was: nothing ran.
    expect(store.get(customActionRequestAtom)).toBe(request)
    expect(shownCard()).toEqual(ANSWER)
  })

  it("runs Regenerate on the fix", async () => {
    const { store } = await renderPanel()
    fireEvent.click(screen.getByRole("button", { name: "confirm-source" }))

    fireEvent.click(regenerateButton())

    expect(store.get(customActionRequestAtom)).toEqual({
      ...request,
      selectionText: "さくら",
      cleanSelection: "さくら",
      rerunNonce: 1,
    })
    expect(screen.getByTestId("source").textContent).toBe("さくら")
    expect(regenerateButton()).not.toHaveAttribute("data-highlighted")
  })

  it("runs Regenerate on what the open editor holds", async () => {
    const { store } = await renderPanel()
    fireEvent.click(screen.getByRole("button", { name: "edit-source" }))
    fireEvent.click(screen.getByRole("button", { name: "type-source" }))
    expect(regenerateButton()).toHaveAttribute("data-highlighted")

    fireEvent.click(regenerateButton())

    expect(store.get(customActionRequestAtom)).toEqual({
      ...request,
      selectionText: "さくら",
      cleanSelection: "さくら",
      rerunNonce: 1,
    })
  })

  it("runs Regenerate on the selection when nothing was fixed", async () => {
    const { store } = await renderPanel()

    fireEvent.click(regenerateButton())

    expect(store.get(customActionRequestAtom)).toEqual({ ...request, rerunNonce: 1 })
  })

  it("drops the fix for a new selection", async () => {
    const { store } = await renderPanel()
    fireEvent.click(screen.getByRole("button", { name: "confirm-source" }))

    act(() => {
      store.set(customActionRequestAtom, {
        ...request,
        selectionText: "梅",
        cleanSelection: "梅",
        sessionKey: 2,
      })
    })

    expect(screen.getByTestId("source").textContent).toBe("梅")
    expect(regenerateButton()).not.toHaveAttribute("data-highlighted")
  })

  it("opens one editor at a time, keeping the note's edits", async () => {
    await renderPanel()
    fireEvent.click(editButton()!)
    fireEvent.change(textbox("Sentence"), { target: { value: "桜が咲いた。" } })

    // Fixing the text closes the note's editor...
    fireEvent.click(screen.getByRole("button", { name: "edit-source" }))
    expect(screen.getByTestId("source-editing").textContent).toBe("true")
    expect(screen.queryByRole("textbox", { name: "Sentence" })).toBeNull()

    // ...and opening the note's editor again closes the text's, with the
    // note's edits still there.
    fireEvent.click(editButton()!)
    expect(screen.getByTestId("source-editing").textContent).toBe("false")
    expect(textbox("Sentence").value).toBe("桜が咲いた。")
  })
})
