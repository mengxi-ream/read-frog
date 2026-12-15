// @vitest-environment jsdom
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { StrictMode } from "react"
import { createMemoryRouter, Link, RouterProvider } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { AutosaveNavigation } from "@/components/form/autosave-navigation"
import { ToastProvider } from "@/components/ui/base-ui/toast"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configSchema } from "@/types/config/config"
import { selectionToolbarCustomActionSchema } from "@/types/config/selection-toolbar"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { CustomActionConfigForm } from ".."
import { selectedCustomActionIdAtom } from "../../atoms"

// Keep remote discovery/auth out of this test. The schema editor, parent form,
// validation, autosave controller, entity writer and navigation are all real.
vi.mock(
  "@/hooks/use-maimemo-connected",
  () => import("@/hooks/__tests__/use-maimemo-connected-stub"),
)

vi.mock("../provider-field", () => ({ ProviderField: () => null }))
vi.mock("../notebase-connection-field", () => ({ NotebaseConnectionField: () => null }))
// The layout's CodeMirror editor and shadow-DOM preview are verified in a browser; the rename
// and delete paths below only touch the form's `layout` value.
vi.mock("../layout-field", () => ({ LayoutField: () => null, ReadOnlyLayoutField: () => null }))

function createAction(): SelectionToolbarCustomAction {
  return {
    id: "mapped-action",
    name: "Vocabulary",
    icon: "tabler:book",
    providerId: "read-frog-ai:gpt-6-luna",
    systemPrompt: "Explain the selected text.",
    prompt: "{{selection}}",
    outputSchema: ["meaning", "example"].map((id) => ({
      id,
      name: id,
      type: "string",
      description: id,
    })),
    sampleData: {
      selection: "A word",
      targetCode: "en",
      values: { meaning: "Its meaning", example: "An example" },
    },
    notebaseConnection: {
      notebaseId: "words",
      notebaseNameSnapshot: "Words",
      connectedAccount: { id: "reader", name: "Reader", email: "reader@example.com" },
      mappings: ["meaning", "example"].map((id) => ({
        id: `${id}-mapping`,
        localFieldId: id,
        notebaseColumnId: `${id}-column`,
        notebaseColumnNameSnapshot: id,
      })),
    },
  }
}

async function setup(
  action: SelectionToolbarCustomAction,
  others: SelectionToolbarCustomAction[] = [],
) {
  const config = structuredClone(DEFAULT_CONFIG)
  config.selectionToolbar.customActions = [action, ...others]
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  await store.set(selectedCustomActionIdAtom, action.id)
  const router = createMemoryRouter([
    {
      path: "/",
      element: (
        <>
          <AutosaveNavigation />
          <CustomActionConfigForm />
          <Link to="/done">Leave editor</Link>
        </>
      ),
    },
    { path: "/done", element: <p>Left editor</p> },
  ])
  render(
    <StrictMode>
      <Provider store={store}>
        <ToastProvider>
          <TooltipProvider>
            <RouterProvider router={router} />
          </TooltipProvider>
        </ToastProvider>
      </Provider>
    </StrictMode>,
  )
  return { router, store }
}

async function deleteMeaning() {
  const row = screen.getByText("meaning", { selector: "span.font-medium" }).parentElement!
  const deleteButton = within(row).getAllByRole("button")[1]!
  fireEvent.click(deleteButton)
  const dialog = await screen.findByRole("alertdialog")
  fireEvent.click(
    within(dialog).getByRole("button", {
      name: "options.selectionToolbar.customActions.form.deleteFieldDialog.confirm",
    }),
  )
}

async function renameMeaning(to: string) {
  const row = screen.getByText("meaning", { selector: "span.font-medium" }).parentElement!
  fireEvent.click(within(row).getAllByRole("button")[0]!)
  const dialog = await screen.findByRole("dialog")
  fireEvent.change(within(dialog).getAllByRole("textbox")[0]!, { target: { value: to } })
  fireEvent.click(
    within(dialog).getByRole("button", {
      name: "options.selectionToolbar.customActions.form.editFieldDialog.save",
    }),
  )
}

const FORM = "options.selectionToolbar.customActions.form"

function openFieldEditor(name: string) {
  const row = screen.getByText(name, { selector: "span.font-medium" }).parentElement!
  fireEvent.click(within(row).getAllByRole("button")[0]!)
  return screen.findByRole("dialog")
}

// Source is the dialog's first select; Field type follows it only for a field the model writes.
async function openSourceOptions(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getAllByRole("combobox")[0]!)
  return screen.findAllByRole("option")
}

// Base UI's Select takes a mouse click on an option only after the pointer went down on it.
function chooseOption(name: string) {
  const option = screen.getByRole("option", { name })
  fireEvent.pointerDown(option, { pointerType: "mouse" })
  fireEvent.click(option)
}

function saveFieldDialog(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getByRole("button", { name: `${FORM}.editFieldDialog.save` }))
}

async function getPersistedAction(): Promise<SelectionToolbarCustomAction> {
  const stored = await fakeBrowser.storage.local.get(CONFIG_STORAGE_KEY)
  return configSchema.parse(stored[CONFIG_STORAGE_KEY]).selectionToolbar.customActions[0]!
}

describe("output schema autosave", () => {
  afterEach(() => vi.restoreAllMocks())
  it("persists mapped-field deletion and removes its mapping before form validation", async () => {
    const action = createAction()
    const { router, store } = await setup(action)
    const writes = vi.spyOn(fakeBrowser.storage.local, "set")
    const expected: SelectionToolbarCustomAction = {
      ...action,
      outputSchema: [action.outputSchema[1]!],
      // The deleted field's sample value goes in the same write.
      sampleData: { ...action.sampleData!, values: { example: "An example" } },
      notebaseConnection: {
        ...action.notebaseConnection!,
        mappings: [action.notebaseConnection!.mappings[1]!],
      },
    }

    await deleteMeaning()

    await waitFor(async () => expect(await getPersistedAction()).toEqual(expected))
    expect(selectionToolbarCustomActionSchema.safeParse(await getPersistedAction()).success).toBe(
      true,
    )
    expect(store.get(configAtom).selectionToolbar.customActions[0]).toEqual(expected)
    const configWrites = writes.mock.calls.filter(([items]) =>
      Object.hasOwn(items, CONFIG_STORAGE_KEY),
    )
    expect(configWrites).toHaveLength(1)
    expect(configWrites[0]![0]).toMatchObject({
      [CONFIG_STORAGE_KEY]: { selectionToolbar: { customActions: [expected] } },
    })

    fireEvent.click(screen.getByRole("link", { name: "Leave editor" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/done"))
    expect(screen.queryByText("options.autosave.leaveTitle")).not.toBeInTheDocument()
  })

  it("preserves the connection and remaining mapping when deleting an unmapped field", async () => {
    const action = createAction()
    action.notebaseConnection!.mappings = [action.notebaseConnection!.mappings[1]!]
    await setup(action)

    await deleteMeaning()

    await waitFor(async () =>
      expect((await getPersistedAction()).outputSchema).toEqual([action.outputSchema[1]!]),
    )
    expect((await getPersistedAction()).notebaseConnection).toEqual(action.notebaseConnection)
  })

  it("deletes a field normally when no Notebase is connected", async () => {
    const action = createAction()
    delete action.notebaseConnection
    await setup(action)

    await deleteMeaning()

    await waitFor(async () =>
      expect((await getPersistedAction()).outputSchema).toEqual([action.outputSchema[1]!]),
    )
    expect((await getPersistedAction()).notebaseConnection).toBeUndefined()
  })

  it("moves the layout's references in the same write as a field rename", async () => {
    const action = createAction()
    action.layout =
      '<p>{{ meaning }}</p>{% if ["meaning"] != blank %}<i>{{ example | upcase }}</i>{% endif %}'
    await setup(action)
    const writes = vi.spyOn(fakeBrowser.storage.local, "set")

    await renameMeaning("definition")

    await waitFor(async () =>
      expect((await getPersistedAction()).outputSchema[0]!.name).toBe("definition"),
    )
    const expectedLayout =
      '<p>{{ ["definition"] }}</p>{% if ["definition"] != blank %}<i>{{ example | upcase }}</i>{% endif %}'
    expect((await getPersistedAction()).layout).toBe(expectedLayout)
    const configWrites = writes.mock.calls.filter(([items]) =>
      Object.hasOwn(items, CONFIG_STORAGE_KEY),
    )
    expect(configWrites).toHaveLength(1)
    expect(configWrites[0]![0]).toMatchObject({
      [CONFIG_STORAGE_KEY]: {
        selectionToolbar: {
          customActions: [
            {
              layout: expectedLayout,
              outputSchema: [expect.objectContaining({ name: "definition" }), expect.anything()],
            },
          ],
        },
      },
    })
  })

  it("keeps the layout and warns when the rename cannot be applied safely", async () => {
    const action = createAction()
    // `definition` is a template local, so a moved reference would read it instead.
    action.layout = '{% assign definition = "x" %}{{ meaning }} {{ definition }}'
    await setup(action)

    await renameMeaning("definition")

    await waitFor(async () =>
      expect((await getPersistedAction()).outputSchema[0]!.name).toBe("definition"),
    )
    expect((await getPersistedAction()).layout).toBe(action.layout)
    expect(
      await screen.findByText("options.selectionToolbar.customActions.form.layout.renameSkipped"),
    ).toBeInTheDocument()
  })

  it("leaves the layout untouched when a field is deleted", async () => {
    const action = createAction()
    action.layout = "<p>{{ meaning }}</p><p>{{ example }}</p>"
    await setup(action)

    await deleteMeaning()

    await waitFor(async () =>
      expect((await getPersistedAction()).outputSchema).toEqual([action.outputSchema[1]!]),
    )
    expect((await getPersistedAction()).layout).toBe(action.layout)
  })
  it("adds a field that holds the selected text", async () => {
    const action = createAction()
    await setup(action)

    fireEvent.click(screen.getByRole("button", { name: `${FORM}.addField` }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getAllByRole("textbox")[0]!, { target: { value: "Sentence" } })
    expect(within(dialog).getByText(`${FORM}.fieldType`)).toBeInTheDocument()
    const options = await openSourceOptions(dialog)
    expect(options.map((option) => option.textContent)).toEqual([
      `${FORM}.fieldSourceModel`,
      `${FORM}.selectionField`,
    ])
    chooseOption(`${FORM}.selectionField`)

    // It is always text, and the model never reads it: no type or description to set.
    await waitFor(() =>
      expect(within(dialog).queryByText(`${FORM}.fieldDescription`)).not.toBeInTheDocument(),
    )
    expect(within(dialog).queryByText(`${FORM}.fieldType`)).not.toBeInTheDocument()
    expect(within(dialog).getByText(`${FORM}.selectionFieldDescription`)).toBeInTheDocument()
    saveFieldDialog(dialog)

    await waitFor(async () =>
      expect((await getPersistedAction()).outputSchema).toEqual([
        ...action.outputSchema,
        {
          id: expect.any(String),
          name: "Sentence",
          type: "string",
          description: "",
          source: "selection",
        },
      ]),
    )
  })

  it("turns a selection field into one the model writes", async () => {
    const action = createAction()
    action.outputSchema.unshift({
      id: "sentence",
      name: "sentence",
      type: "string",
      description: "",
      source: "selection",
    })
    await setup(action)

    const dialog = await openFieldEditor("sentence")
    expect(within(dialog).queryByText(`${FORM}.fieldType`)).not.toBeInTheDocument()
    expect(within(dialog).queryByText(`${FORM}.fieldDescription`)).not.toBeInTheDocument()
    await openSourceOptions(dialog)
    chooseOption(`${FORM}.fieldSourceModel`)
    expect(await within(dialog).findByText(`${FORM}.fieldType`)).toBeInTheDocument()
    const description = await within(dialog).findByPlaceholderText(
      `${FORM}.fieldDescriptionPlaceholder`,
    )
    fireEvent.change(description, { target: { value: "The sentence, corrected" } })
    saveFieldDialog(dialog)

    await waitFor(async () =>
      expect((await getPersistedAction()).outputSchema[0]).toEqual({
        id: "sentence",
        name: "sentence",
        type: "string",
        description: "The sentence, corrected",
      }),
    )
  })

  it("keeps the only field the model writes from becoming a selection field", async () => {
    const action = createAction()
    action.outputSchema[1] = {
      ...action.outputSchema[1]!,
      description: "",
      source: "selection",
    }
    await setup(action)

    const dialog = await openFieldEditor("meaning")
    await openSourceOptions(dialog)

    expect(screen.getByRole("option", { name: `${FORM}.selectionField` })).toHaveAttribute(
      "aria-disabled",
      "true",
    )
    expect(screen.getByRole("option", { name: `${FORM}.fieldSourceModel` })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    )
  })
})

describe("an action's name", () => {
  afterEach(() => vi.restoreAllMocks())

  // Sync keeps both of two actions made alike on two devices.
  it("that another action has too does not keep a change of the action from saving", async () => {
    const action = createAction()
    await setup(action, [{ ...createAction(), id: "made-alike" }])

    await deleteMeaning()

    await waitFor(
      async () =>
        expect((await getPersistedAction()).outputSchema).toEqual([action.outputSchema[1]!]),
      { timeout: 3_000 },
    )
  })

  it("is refused when the user gives the action one another action has", async () => {
    const action = createAction()
    await setup(action, [{ ...createAction(), id: "grammar", name: "Grammar" }])

    fireEvent.change(screen.getByLabelText(`${FORM}.name`), { target: { value: "Grammar" } })

    expect(
      await screen.findByText("options.selectionToolbar.customActions.errors.duplicateName"),
    ).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    expect((await getPersistedAction()).name).toBe("Vocabulary")
  })
})
