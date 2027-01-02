// @vitest-environment jsdom
import type { NotebaseGetSchemaOutput } from "@read-frog/api-contract"
import type { LiquidCodeEditorHandle } from "@/components/ui/liquid-code-editor"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomActionOutputField } from "@/types/config/selection-toolbar"
import { formatFieldRef } from "@read-frog/layout-engine/contract"
import { lintLayout } from "@read-frog/layout-engine/editor"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  buildActionSaveSnippet,
  buildAnkiSnippet,
  buildMaimemoSnippet,
  buildNotebaseSnippet,
  buildVocabProfileSnippet,
  saveListStylesToPrepend,
} from "@/utils/layout-calls/snippets"
import { analyzeLayoutCallUsage, replaceLayoutIds } from "@/utils/layout-calls/usage"
import { CUSTOM_ACTION_LAYOUT_HOST } from "@/utils/layout-host/host"
import { LayoutCallMenu } from "../layout-call-menu"
import { LayoutCallUsageList } from "../layout-call-usage"
import { useLayoutNotebases } from "../use-layout-notebases"

const CALLS = "options.selectionToolbar.customActions.form.layout.calls"
const NOTEBASE = "options.selectionToolbar.customActions.form.notebase"

const session = vi.hoisted(() => ({ user: { id: "reader" } as { id: string } | null }))
vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: session.user ? { user: session.user } : null, isPending: false }),
  },
}))

function createColumn(notebaseId: string, id: string, name: string, type = "string") {
  return {
    id,
    notebaseId,
    name,
    config: { type } as never,
    position: 0,
    isPrimary: false,
    wrap: false,
    width: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }
}

const schemas: Record<string, NotebaseGetSchemaOutput> = {
  "nb-1": {
    id: "nb-1",
    name: "Vocabulary",
    updatedAt: new Date(),
    notebaseColumns: [
      createColumn("nb-1", "c-word", "Word"),
      createColumn("nb-1", "c-meaning", " meaning "),
      createColumn("nb-1", "c-notes", "Notes"),
    ],
  },
  "nb-2": {
    id: "nb-2",
    name: "Reading",
    updatedAt: new Date(),
    notebaseColumns: [createColumn("nb-2", "r-title", "Title")],
  },
}
const asked = vi.hoisted(() => ({
  list: 0,
  schemas: [] as string[],
  failList: false,
  failSchemas: false,
}))

vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    notebase: {
      list: {
        queryOptions: ({ input: _input, ...options }: Record<string, unknown>) => ({
          ...options,
          queryKey: ["notebase", "list"],
          queryFn: async () => {
            asked.list += 1
            if (asked.failList) throw new Error("offline")
            return Object.values(schemas).map(({ id, name }) => ({ id, name }))
          },
        }),
      },
      getSchema: {
        queryOptions: ({ input, ...options }: { input: { id: string } }) => ({
          ...options,
          queryKey: ["notebase", "schema", input.id],
          queryFn: async () => {
            asked.schemas.push(input.id)
            if (asked.failSchemas) throw new Error("offline")
            return schemas[input.id]
          },
        }),
      },
    },
  },
}))

function field(name: string): SelectionToolbarCustomActionOutputField {
  return { id: `field-${name}`, name, type: "string", description: "" }
}

const WORDS = '[{"word":"ephemeral","meaning":"short-lived"},{"word":"plane","meaning":"aircraft"}]'

// Stored too: the config atom reads storage again once mounted.
async function renderWith(
  children: React.ReactNode,
  configure: (config: Config) => void = () => {},
) {
  const config: Config = structuredClone(DEFAULT_CONFIG)
  configure(config)
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>{children}</Provider>
    </QueryClientProvider>,
  )
  return Object.assign(view, { queryClient })
}

async function pick(trigger: HTMLElement, optionText: string) {
  await act(async () => {
    for (const type of ["pointerdown", "mousedown", "click"]) {
      trigger.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }))
    }
  })
  // The mousedown also schedules an open for the next animation frame. Let it run
  // now: picking first closes the select, and that late open then reopens it.
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  // A Notebase's columns may still be on their way when its select opens.
  const option = await waitFor(() => {
    const found = screen
      .getAllByRole("option")
      .find((element) => element.textContent === optionText)
    if (!found) throw new Error(`no option ${optionText}`)
    return found
  })
  await act(async () => {
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      option.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }))
    }
  })
}

/** The select showing `text` now, in the open dialog. */
async function selectShowing(text: string) {
  const dialog = await screen.findByRole("dialog")
  return await waitFor(() => {
    const trigger = within(dialog)
      .getAllByRole("combobox")
      // After the text comes the trigger's arrow.
      .find((element) => element.textContent?.startsWith(text))
    if (!trigger) throw new Error(`no select shows ${text}`)
    return trigger
  })
}

/** The column select on the mapping row that starts with `label`. */
async function rowSelect(label: string) {
  const dialog = await screen.findByRole("dialog")
  return await waitFor(() => {
    const row = within(dialog)
      .getAllByText(label, { exact: true })
      .map((element) => element.closest("div"))
      .find((element) => element?.querySelector('[role="combobox"]'))
    const trigger = row?.querySelector<HTMLElement>('[role="combobox"]')
    if (!trigger) throw new Error(`no row for ${label}`)
    return trigger
  })
}

beforeEach(() => {
  session.user = { id: "reader" }
  asked.list = 0
  asked.schemas = []
  asked.failList = false
  asked.failSchemas = false
})

afterEach(async () => {
  cleanup()
  await fakeBrowser.storage.local.clear()
})

describe("the layout toolbar's function menu", () => {
  async function renderMenu(
    options: {
      source?: string
      outputSchema?: SelectionToolbarCustomActionOutputField[]
      sampleValues?: Record<string, string>
      configure?: (config: Config) => void
    } = {},
  ) {
    const insert = vi.fn<LiquidCodeEditorHandle["insert"]>()
    const editor = { current: { insert, focus: vi.fn<() => void>() } }
    const outputSchema = options.outputSchema ?? [field("Word"), field("Meaning")]
    const { queryClient } = await renderWith(
      <LayoutCallMenu
        source={options.source ?? ""}
        outputSchema={outputSchema}
        sampleValues={options.sampleValues ?? { Word: "ephemeral", Meaning: "short-lived" }}
        editor={editor}
      />,
      options.configure,
    )
    return { insert, outputSchema, queryClient }
  }

  async function choose(fn: string) {
    const trigger = screen.getByRole("button", { name: `${CALLS}.menu` })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    const menu = await screen.findByRole("menu")
    fireEvent.click(within(menu).getByRole("menuitem", { name: new RegExp(`${fn}$`) }))
  }

  it("lists where a layout can save and what it can read, each with the function it writes", async () => {
    await renderMenu()
    const trigger = screen.getByRole("button", { name: `${CALLS}.menu` })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    const menu = await screen.findByRole("menu")

    expect(within(menu).getByText(`${CALLS}.menuSave`)).toBeInTheDocument()
    expect(within(menu).getByText(`${CALLS}.menuRead`)).toBeInTheDocument()
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.querySelector("code")?.textContent),
    ).toEqual([
      "notebase.add",
      "anki.add",
      "maimemo.add",
      "action.save",
      "vocab.profile",
      "notebase.find",
    ])
  })

  it("writes a read of the reader's level at the cursor", async () => {
    const { insert } = await renderMenu()
    await choose("vocab.profile")

    expect(insert).toHaveBeenCalledExactlyOnceWith(
      buildVocabProfileSnippet("en", `${CALLS}.levelLabel`),
    )
  })

  it("writes Anki and follow-the-Dictionary triggers from the first fields the model writes", async () => {
    const { insert, outputSchema } = await renderMenu()
    const [word, meaning] = ["Word", "Meaning"].map((name) => formatFieldRef(name))

    await choose("anki.add")
    expect(insert).toHaveBeenLastCalledWith(
      buildAnkiSnippet("name", "Basic", [
        { ankiField: "Front", expression: word! },
        { ankiField: "Back", expression: meaning! },
      ]),
    )
    await choose("action.save")
    const follow = buildActionSaveSnippet("default-dictionary", [
      { fieldId: "default-dictionary-term", expression: word! },
      { fieldId: "default-dictionary-definition", expression: meaning! },
      { fieldId: "default-dictionary-context", expression: "ctx.selection" },
    ])
    expect(insert).toHaveBeenLastCalledWith(follow)
    for (const [snippet] of insert.mock.calls) {
      expect(lintLayout(snippet, CUSTOM_ACTION_LAYOUT_HOST, outputSchema)).toEqual([])
    }
  })

  it("writes the Maimemo notepad an action already saves to, or says where to find one", async () => {
    const withoutNotepad = await renderMenu()
    await choose("maimemo.add")
    expect(withoutNotepad.insert).toHaveBeenCalledExactlyOnceWith(
      `{% # ${CALLS}.maimemoHint %}\n${buildMaimemoSnippet("", formatFieldRef("Word"))}`,
    )
    cleanup()

    const withNotepad = await renderMenu({
      configure: (config) => {
        config.selectionToolbar.builtInActions.dictionary.maimemo = {
          enabled: true,
          notepadId: "pad-9",
          notepadTitle: "Read Frog",
        }
      },
    })
    await choose("maimemo.add")
    expect(withNotepad.insert).toHaveBeenCalledExactlyOnceWith(
      buildMaimemoSnippet("pad-9", formatFieldRef("Word")),
    )
  })

  it("asks which Notebase and which columns, matching columns by name, then writes the trigger", async () => {
    const { insert, outputSchema } = await renderMenu()
    await choose("notebase.add")

    const insertButton = await screen.findByRole("button", { name: `${CALLS}.insert` })
    expect(insertButton).toBeDisabled()
    await pick(await selectShowing(`${NOTEBASE}.tablePlaceholder`), "Vocabulary")

    // Each control says what it is to a screen reader.
    const dialog = screen.getByRole("dialog")
    for (const name of [`${CALLS}.saveWhat`, `${CALLS}.toNotebase`, "Word", `${CALLS}.selection`]) {
      expect(within(dialog).getByRole("combobox", { name })).toBeInTheDocument()
    }
    expect(within(dialog).getByRole("switch", { name: `${CALLS}.markSaved` })).toBeChecked()
    expect(within(dialog).getByText(`${CALLS}.mappingSummary`)).toBeInTheDocument()

    // Same name, whatever its case or the spaces around it.
    expect(await rowSelect("Word")).toHaveTextContent("Word")
    expect(await rowSelect("Meaning")).toHaveTextContent("meaning")
    expect(await rowSelect(`${CALLS}.selection`)).toHaveTextContent(`${NOTEBASE}.skipFieldOption`)
    await pick(await rowSelect(`${CALLS}.selection`), "Notes")

    await waitFor(() => expect(insertButton).toBeEnabled())
    fireEvent.click(insertButton)
    const snippet = buildNotebaseSnippet({
      notebaseId: "nb-1",
      listField: null,
      itemKeys: [],
      columns: [
        { columnId: "c-word", expression: formatFieldRef("Word") },
        { columnId: "c-meaning", expression: formatFieldRef("Meaning") },
        { columnId: "c-notes", expression: "ctx.selection" },
      ],
      find: {
        columnId: "c-word",
        expression: formatFieldRef("Word"),
        showColumnId: "c-meaning",
      },
      save: true,
      saveAll: true,
      group: "saves",
      savedBeforeLabel: `${CALLS}.savedBeforeLabel`,
    })
    expect(insert).toHaveBeenCalledExactlyOnceWith(snippet, {
      prepend: saveListStylesToPrepend(""),
    })
    expect(lintLayout(snippet, CUSTOM_ACTION_LAYOUT_HOST, outputSchema)).toEqual([])
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("offers each item of a list the answer holds, with a trigger for all of them", async () => {
    const outputSchema = [field("Sentence"), field("Words")]
    const { insert } = await renderMenu({
      outputSchema,
      sampleValues: { Sentence: "A sentence.", Words: WORDS },
      // A list the layout has already, with its own trigger for all.
      source: '<style>.rf-save-row{}</style><button data-call-all="saves"></button>',
    })
    await choose("notebase.add")

    // The list comes first: it is what a save trigger per row is for.
    await selectShowing(`${CALLS}.eachOf`)
    await pick(await selectShowing(`${NOTEBASE}.tablePlaceholder`), "Vocabulary")
    expect(await rowSelect("word")).toHaveTextContent("Word")
    expect(await rowSelect("meaning")).toHaveTextContent("meaning")
    // The example is cut to one line, as the name is: from the end, whichever way it runs.
    const dialog = within(await screen.findByRole("dialog"))
    for (const text of ["ephemeral", "word"]) {
      expect(dialog.getByText(text, { exact: true })).toHaveAttribute("dir", "auto")
    }

    fireEvent.click(await screen.findByRole("button", { name: `${CALLS}.insert` }))
    const snippet = buildNotebaseSnippet({
      notebaseId: "nb-1",
      listField: "Words",
      itemKeys: ["word", "meaning"],
      columns: [
        { columnId: "c-word", expression: "item.word" },
        { columnId: "c-meaning", expression: "item.meaning" },
      ],
      find: {
        columnId: "c-word",
        expression: "item.word",
        itemKey: "word",
        showColumnId: "c-meaning",
      },
      save: true,
      saveAll: true,
      // Not the first list's group: its "save all" would take these notes too.
      group: "saves-2",
      savedBeforeLabel: `${CALLS}.savedBeforeLabel`,
    })
    // The layout styles the rows already: nothing to put before the snippet.
    expect(insert).toHaveBeenCalledExactlyOnceWith(snippet, { prepend: "" })
    expect(snippet).toContain('data-call-all="saves-2"')
    // Nothing but that the snippet alone leaves the other field out.
    expect(
      lintLayout(snippet, CUSTOM_ACTION_LAYOUT_HOST, outputSchema).map(({ code }) => code),
    ).toEqual(["fieldNotShown"])
  })

  it("writes only the look at what was saved before, when that is what was asked for", async () => {
    const { insert } = await renderMenu()
    await choose("notebase.find")
    await pick(await selectShowing(`${NOTEBASE}.tablePlaceholder`), "Vocabulary")
    await rowSelect("Word")
    // Nothing is saved here: the rows say what is used, not what is saved.
    const dialog = screen.getByRole("dialog")
    expect(within(dialog).getByText(`${CALLS}.findSummary`)).toBeInTheDocument()
    expect(within(dialog).queryByText(`${CALLS}.mappingSummary`)).not.toBeInTheDocument()
    expect(await rowSelect(`${CALLS}.selection`)).toHaveTextContent(`${CALLS}.notUsed`)

    fireEvent.click(await screen.findByRole("button", { name: `${CALLS}.insert` }))
    const [snippet] = insert.mock.calls[0]!
    expect(snippet).toContain('"notebase.find" | call: notebase: "nb-1", column: "c-word"')
    expect(snippet).not.toContain("notebase.add")
    expect(snippet).not.toContain("data-call")
  })

  it("says so when the Notebases cannot be read, and reads them again when asked", async () => {
    asked.failList = true
    await renderMenu()
    await choose("notebase.add")

    expect(await screen.findByText(`${CALLS}.loadFailed`)).toBeInTheDocument()
    asked.failList = false
    fireEvent.click(screen.getByRole("button", { name: `${CALLS}.retry` }))

    await pick(await selectShowing(`${NOTEBASE}.tablePlaceholder`), "Vocabulary")
    expect(screen.queryByText(`${CALLS}.loadFailed`)).not.toBeInTheDocument()
  })

  it("keeps the Notebases it has read when a later refresh of them fails", async () => {
    const { queryClient } = await renderMenu()
    await choose("notebase.add")
    await selectShowing(`${NOTEBASE}.tablePlaceholder`)
    await waitFor(() => expect(asked.list).toBe(1))

    asked.failList = true
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["notebase", "list"] })
    })

    expect(asked.list).toBe(2)
    expect(screen.queryByText(`${CALLS}.loadFailed`)).not.toBeInTheDocument()
    await pick(await selectShowing(`${NOTEBASE}.tablePlaceholder`), "Vocabulary")
  })

  it("says so when a Notebase's fields cannot be read, and reads them again when asked", async () => {
    asked.failSchemas = true
    await renderMenu()
    await choose("notebase.add")
    await pick(await selectShowing(`${NOTEBASE}.tablePlaceholder`), "Vocabulary")

    expect(await screen.findByText(`${CALLS}.loadFailed`)).toBeInTheDocument()
    asked.failSchemas = false
    fireEvent.click(screen.getByRole("button", { name: `${CALLS}.retry` }))

    expect(await rowSelect("Word")).toHaveTextContent("Word")
    expect(screen.queryByText(`${CALLS}.loadFailed`)).not.toBeInTheDocument()
  })

  it("asks a signed-out reader to sign in, and reads no Notebase", async () => {
    session.user = null
    await renderMenu()
    await choose("notebase.add")

    expect(await screen.findByText(`${CALLS}.signInFirst`)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: `${CALLS}.insert` })).toBeDisabled()
    expect(asked.list).toBe(0)
  })
})

describe("what a layout uses, under its editor", () => {
  const OWN =
    '{% assign me = "vocab.profile" | call: lang: "ja" %}' +
    '{% assign found = "notebase.find" | call: notebase: "nb-1", column: "c-word", values: Word, show: "c-meaning" %}' +
    '{% assign save = "notebase.add" | action: notebase: "nb-1", c-word: Word %}' +
    '{% assign anki = "anki.add" | action: deck: "English", type: "Basic", Front: Word %}' +
    '{% assign pad = "maimemo.add" | action: notepad: "pad-1", word: Word %}' +
    '{% assign follow = "action.save" | action: action: "default-dictionary", default-dictionary-term: Word %}'
  const COPIED =
    '{% assign found = "notebase.find" | call: notebase: "nb-x", column: "x-word", values: Word %}' +
    '{% assign save = "notebase.add" | action: notebase: "nb-x", x-word: Word, x-meaning: Meaning %}' +
    '<button data-call="{{ save }}"></button>'

  function Usage({
    source,
    onReplaceIds,
  }: {
    source: string
    onReplaceIds: (replacements: Map<string, string>, notebaseId: string) => void
  }) {
    const usage = analyzeLayoutCallUsage(source)
    const ids = [...new Set(usage.ids.flatMap((ref) => (ref.role === "notebase" ? [ref.id] : [])))]
    const notebases = useLayoutNotebases(ids, ids.length > 0)
    return <LayoutCallUsageList usage={usage} notebases={notebases} onReplaceIds={onReplaceIds} />
  }

  it("shows nothing for a layout that calls nothing, and asks for nothing", async () => {
    const { container } = await renderWith(
      <Usage source="<p>{{ Word }}</p>" onReplaceIds={() => {}} />,
    )

    expect(container).toBeEmptyDOMElement()
    expect(asked.list).toBe(0)
  })

  it("lists what the layout reads and where it saves", async () => {
    await renderWith(<Usage source={OWN} onReplaceIds={() => {}} />)

    await waitFor(() => expect(asked.schemas).toEqual(["nb-1"]))
    const chips = [...document.querySelectorAll('[data-slot="layout-call-usage"] > span')].map(
      (chip) => chip.textContent,
    )
    expect(chips).toEqual([
      `${CALLS}.uses`,
      `${CALLS}.useLevel`,
      `${CALLS}.useFind`,
      `${CALLS}.useAdd`,
      `${CALLS}.useAnki`,
      `${CALLS}.useMaimemo`,
      `${CALLS}.useFollow`,
    ])
    expect(screen.queryByText(`${CALLS}.notebaseMissing`)).not.toBeInTheDocument()
  })

  it("says what the layout does with a Notebase that is not the reader's: reads, saves, or both", async () => {
    const [find, save] = COPIED.split("%}").map((part) => `${part}%}`)
    for (const [source, text] of [
      [COPIED, `${CALLS}.notebaseMissing`],
      [find!, `${CALLS}.notebaseMissingRead`],
      [save!, `${CALLS}.notebaseMissingSave`],
    ] as const) {
      await renderWith(<Usage source={source} onReplaceIds={() => {}} />)
      expect(await screen.findByText(text)).toBeInTheDocument()
      cleanup()
    }
  })

  // A function named by what the layout computes still runs: it is not passed over.
  it("warns of what the layout reads or saves by a function name it computes", async () => {
    await renderWith(
      <Usage
        source={`{{ name | call }}{% assign save = fn | action: notebase: "nb-1" %}`}
        onReplaceIds={() => {}}
      />,
    )

    expect(await screen.findByText(`${CALLS}.useComputedRead`)).toBeInTheDocument()
    expect(screen.getByText(`${CALLS}.useComputedSave`)).toBeInTheDocument()
  })

  it("marks a Notebase that is not the reader's, and swaps in the one they pick", async () => {
    const onReplaceIds = vi.fn<(replacements: Map<string, string>, notebaseId: string) => void>()
    await renderWith(<Usage source={COPIED} onReplaceIds={onReplaceIds} />)

    expect(await screen.findByText(`${CALLS}.notebaseMissing`)).toBeInTheDocument()
    // Its uses are the warning's to tell, not chips of their own.
    expect(screen.queryByText(`${CALLS}.useAdd`)).not.toBeInTheDocument()
    // Someone else's Notebase: its columns are not asked for.
    expect(asked.schemas).toEqual([])

    fireEvent.click(screen.getByRole("button", { name: `${CALLS}.pickAgain` }))
    const apply = await screen.findByRole("button", { name: `${CALLS}.apply` })
    expect(apply).toBeDisabled()
    await pick(await selectShowing(`${NOTEBASE}.tablePlaceholder`), "Vocabulary")
    // Each column the layout names, by what it saves into it.
    await pick(await rowSelect("Word"), "Word")
    expect(apply).toBeDisabled()
    await pick(await rowSelect("Meaning"), " meaning ")
    await waitFor(() => expect(apply).toBeEnabled())
    fireEvent.click(apply)

    expect(onReplaceIds).toHaveBeenCalledTimes(1)
    const [replacements, notebaseId] = onReplaceIds.mock.calls[0]!
    expect(notebaseId).toBe("nb-x")
    expect([...replacements]).toEqual([
      ["nb-x", "nb-1"],
      ["x-word", "c-word"],
      ["x-meaning", "c-meaning"],
    ])
    // What the editor then holds: the reader's ids, wherever the layout spelled the others.
    expect(replaceLayoutIds(COPIED, analyzeLayoutCallUsage(COPIED).ids, replacements)).toBe(
      COPIED.replaceAll("nb-x", "nb-1")
        .replaceAll("x-word", "c-word")
        .replaceAll("x-meaning", "c-meaning"),
    )
  })
})
