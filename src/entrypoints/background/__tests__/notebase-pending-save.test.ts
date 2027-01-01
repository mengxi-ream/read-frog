import type { NotebaseCreateInput, NotebaseGetSchemaOutput } from "@read-frog/api-contract"
import type { Browser } from "#imports"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { PendingCreateNotebaseSave, PendingNotebaseSave } from "@/utils/notebase/pending-save"
import { ORPCError } from "@orpc/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { env } from "@/env"
import { onSessionCookiesChange } from "@/utils/auth/safari-session"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import {
  buildNotebaseCreateInputFromPending,
  createPendingConnectedNotebaseSave,
  createPendingNotebaseSave,
  pendingNotebaseSaveSchema,
} from "@/utils/notebase/pending-save"
import {
  createNotebasePendingSaveProcessor,
  setupNotebasePendingSaveProcessor,
} from "../notebase-pending-save"

vi.mock("@/utils/auth/safari-session", () => ({
  fetchWithSessionToken: vi.fn<typeof fetch>(),
  onSessionCookiesChange: vi.fn<(listener: () => void) => void>(),
}))

function cloneConfig(config: Config): Config {
  return JSON.parse(JSON.stringify(config)) as Config
}

function createAction(): SelectionToolbarCustomAction {
  return {
    id: "action-1",
    name: "Summarize",
    icon: "tabler:sparkles",
    providerId: "provider-1",
    systemPrompt: "system",
    prompt: "prompt",
    outputSchema: [
      {
        id: "field-summary",
        name: "summary",
        type: "string",
        description: "",
      },
    ],
  }
}

function createConfig(action: SelectionToolbarCustomAction) {
  const config = cloneConfig(DEFAULT_CONFIG)
  config.selectionToolbar.customActions = [action]
  return config
}

function createBuiltInDictionaryConfig() {
  const config = cloneConfig(DEFAULT_CONFIG)
  return {
    action: getBuiltInDictionaryAction(config.selectionToolbar),
    config,
  }
}

function createConnectedAction(): SelectionToolbarCustomAction {
  return {
    ...createAction(),
    notebaseConnection: {
      notebaseId: "notebase-1",
      notebaseNameSnapshot: "Summarize Notes",
      connectedAccount: {
        id: "user-1",
        name: "Reader",
        email: "reader@example.com",
        image: null,
      },
      mappings: [
        {
          id: "mapping-1",
          localFieldId: "field-summary",
          notebaseColumnId: "column-summary",
          notebaseColumnNameSnapshot: "Summary",
        },
      ],
    },
  }
}

function createConnectedBuiltInDictionaryConfig() {
  const config = cloneConfig(DEFAULT_CONFIG)
  const dictionary = getBuiltInDictionaryAction(config.selectionToolbar)
  const field = dictionary.outputSchema[0]!
  config.selectionToolbar.builtInActions.dictionary.notebaseConnection = {
    notebaseId: "notebase-1",
    notebaseNameSnapshot: "Dictionary Notes",
    connectedAccount: {
      id: "user-1",
      name: "Reader",
      email: "reader@example.com",
      image: null,
    },
    mappings: [
      {
        id: "mapping-1",
        localFieldId: field.id,
        notebaseColumnId: "column-dictionary",
        notebaseColumnNameSnapshot: field.name,
      },
    ],
  }

  return {
    action: getBuiltInDictionaryAction(config.selectionToolbar),
    config,
  }
}

function createDeps({
  pending,
  config,
  authenticated,
}: {
  pending: PendingNotebaseSave
  config: Config
  authenticated: boolean
}) {
  return {
    waitUntilReady: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    getPendingNotebaseSave: vi.fn<(...args: any[]) => any>().mockResolvedValue(pending),
    setPendingNotebaseSave: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    clearPendingNotebaseSave: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    getConfig: vi.fn<(...args: any[]) => any>().mockResolvedValue(config),
    setConfig: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    getAuthenticatedAccount: vi
      .fn<(...args: any[]) => any>()
      .mockResolvedValue(
        authenticated
          ? { id: "user-1", name: "Reader", email: "reader@example.com", image: null }
          : null,
      ),
    createNotebase: vi.fn<(...args: any[]) => any>().mockResolvedValue({ txid: 1 }),
    createRow: vi.fn<(...args: any[]) => any>().mockResolvedValue({ txid: 1 }),
    createRows: vi.fn<(...args: any[]) => any>().mockResolvedValue({ txid: 1 }),
    listNotebases: vi
      .fn<(...args: any[]) => any>()
      .mockResolvedValue([{ id: "notebase-1", name: "Summarize Notes" }]),
    getSchema: vi.fn<(...args: any[]) => any>(),
    openNotebasePage: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    openActionOptions: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    completeGuideDictionaryNotebase: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    reportNoteSave: vi.fn<(...args: any[]) => any>(),
    now: () => 1_000,
  }
}

function createMatchingSchema(pending: PendingCreateNotebaseSave): NotebaseGetSchemaOutput {
  return {
    id: pending.notebaseId,
    name: pending.actionName,
    updatedAt: new Date(),
    notebaseColumns: pending.columns.map((column, index) => ({
      id: column.notebaseColumnId,
      notebaseId: pending.notebaseId,
      name: column.notebaseColumnName,
      config:
        column.localFieldType === "number"
          ? { type: "number", decimal: 0, format: "number" }
          : { type: "string" },
      position: index,
      isPrimary: index === 0,
      wrap: false,
      width: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  }
}

function createConnectedSchema(): NotebaseGetSchemaOutput {
  return {
    id: "notebase-1",
    name: "Summarize Notes",
    updatedAt: new Date(),
    notebaseColumns: [
      {
        id: "column-summary",
        notebaseId: "notebase-1",
        name: "Summary",
        config: { type: "string" },
        position: 0,
        isPrimary: true,
        wrap: false,
        width: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
  }
}

function createBuiltInConnectedSchema(
  action: SelectionToolbarCustomAction,
): NotebaseGetSchemaOutput {
  const connection = action.notebaseConnection!
  const mapping = connection.mappings[0]!
  const field = action.outputSchema.find((candidate) => candidate.id === mapping.localFieldId)!

  return {
    id: connection.notebaseId,
    name: connection.notebaseNameSnapshot,
    updatedAt: new Date(),
    notebaseColumns: [
      {
        id: mapping.notebaseColumnId,
        notebaseId: connection.notebaseId,
        name: mapping.notebaseColumnNameSnapshot,
        config:
          field.type === "number"
            ? { type: "number", decimal: 0, format: "number" }
            : { type: "string" },
        position: 0,
        isPrimary: true,
        wrap: false,
        width: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
  }
}

describe("notebase pending save processor", () => {
  it("waits for config and i18n readiness before reading pending work", async () => {
    let resolveReady!: () => void
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve
    })
    const action = createAction()
    const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000)
    const deps = createDeps({
      pending,
      config: createConfig(action),
      authenticated: false,
    })
    deps.waitUntilReady.mockReturnValueOnce(ready)
    deps.getPendingNotebaseSave.mockResolvedValueOnce(null)

    const processing = createNotebasePendingSaveProcessor(deps)("startup")
    await Promise.resolve()

    expect(deps.waitUntilReady).toHaveBeenCalledTimes(1)
    expect(deps.getPendingNotebaseSave).not.toHaveBeenCalled()
    expect(deps.getConfig).not.toHaveBeenCalled()
    expect(deps.clearPendingNotebaseSave).not.toHaveBeenCalled()

    resolveReady()
    await processing

    expect(deps.getPendingNotebaseSave).toHaveBeenCalledTimes(1)
  })

  it("clears expired pending saves without probing auth or calling create", async () => {
    const action = createAction()
    const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000)
    pending.expiresAt = 999
    const deps = createDeps({
      pending,
      config: createConfig(action),
      authenticated: true,
    })

    await createNotebasePendingSaveProcessor(deps)("startup")

    expect(deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
    expect(deps.getAuthenticatedAccount).not.toHaveBeenCalled()
    expect(deps.createNotebase).not.toHaveBeenCalled()
  })

  it("clears schema-changed pending saves without probing auth or calling create", async () => {
    const action = createAction()
    const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000)
    const deps = createDeps({
      pending,
      config: createConfig({
        ...action,
        outputSchema: [{ ...action.outputSchema[0]!, name: "changed" }],
      }),
      authenticated: true,
    })

    await createNotebasePendingSaveProcessor(deps)("startup")

    expect(deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
    expect(deps.getAuthenticatedAccount).not.toHaveBeenCalled()
    expect(deps.createNotebase).not.toHaveBeenCalled()
    expect(deps.openNotebasePage).not.toHaveBeenCalled()
  })

  it("keeps pending work while logged out and resumes after auth", async () => {
    const action = createAction()
    const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000)
    const loggedOutDeps = createDeps({
      pending,
      config: createConfig(action),
      authenticated: false,
    })

    await createNotebasePendingSaveProcessor(loggedOutDeps)("startup")

    expect(loggedOutDeps.createNotebase).not.toHaveBeenCalled()
    expect(loggedOutDeps.clearPendingNotebaseSave).not.toHaveBeenCalled()
    expect(loggedOutDeps.openNotebasePage).not.toHaveBeenCalled()

    const loggedInDeps = createDeps({
      pending,
      config: createConfig(action),
      authenticated: true,
    })

    await createNotebasePendingSaveProcessor(loggedInDeps)("auth-cookie-change")

    expect(loggedInDeps.createNotebase).toHaveBeenCalledWith(
      buildNotebaseCreateInputFromPending(pending),
      { surface: "custom_action", isGuide: false },
    )
    expect(loggedInDeps.reportNoteSave).toHaveBeenCalledExactlyOnceWith({
      surface: "selection_toolbar",
      saveSource: "custom_action",
      isGuide: false,
      noteCount: 1,
      path: "after_login",
      startedAt: pending.createdAt,
    })
    expect(loggedInDeps.setConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        selectionToolbar: expect.objectContaining({
          customActions: [
            expect.objectContaining({
              id: "action-1",
              notebaseConnection: expect.objectContaining({
                notebaseId: pending.notebaseId,
              }),
            }),
          ],
        }),
      }),
    )
    expect(loggedInDeps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
    expect(loggedInDeps.openNotebasePage).toHaveBeenCalledWith(pending.notebaseId)
    expect(loggedInDeps.completeGuideDictionaryNotebase).not.toHaveBeenCalled()
  })

  it("completes the guide Dictionary Notebase flow after pending create resume when guide metadata is present", async () => {
    const { action, config } = createBuiltInDictionaryConfig()
    const field = action.outputSchema[0]!
    const pending = createPendingNotebaseSave(action, [{ [field.name]: "frog" }], 1_000, {
      guideDictionaryNotebaseTracking: {
        id: "tracking-1",
        actionId: "default-dictionary",
        sourceUrl: "https://readfrog.app/guide/step-4",
        startedAt: 1_000,
        expiresAt: 1_801_000,
      },
    })
    const deps = createDeps({
      pending,
      config,
      authenticated: true,
    })

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.createNotebase).toHaveBeenCalledWith(buildNotebaseCreateInputFromPending(pending), {
      surface: "custom_action",
      isGuide: true,
    })
    expect(deps.reportNoteSave).toHaveBeenCalledWith(
      expect.objectContaining({ path: "after_login", isGuide: true }),
    )
    expect(deps.completeGuideDictionaryNotebase).toHaveBeenCalledWith({
      trackingId: "tracking-1",
      actionId: "default-dictionary",
      notebaseId: pending.notebaseId,
      sourceUrl: "https://readfrog.app/guide/step-4",
    })
  })

  it("opens the notebase page after duplicate-create recovery succeeds", async () => {
    const action = createAction()
    const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000)
    const deps = createDeps({
      pending,
      config: createConfig(action),
      authenticated: true,
    })
    deps.createNotebase.mockRejectedValueOnce(new Error("duplicate"))
    deps.getSchema.mockResolvedValueOnce(createMatchingSchema(pending))

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.setConfig).toHaveBeenCalledTimes(1)
    expect(deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
    expect(deps.openNotebasePage).toHaveBeenCalledWith(pending.notebaseId)
    // Its note goes in under its id: there already when this create made the
    // Notebase, new when an earlier save with other notes did.
    expect(deps.createRow).toHaveBeenCalledExactlyOnceWith(
      {
        notebaseId: pending.notebaseId,
        data: { id: pending.rows[0]!.id, cells: pending.rows[0]!.cells },
      },
      expect.anything(),
    )
  })

  it("keeps a pending create whose Notebase is there but will not take its notes", async () => {
    const action = createAction()
    const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000)
    const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
    deps.createNotebase.mockRejectedValueOnce(
      new ORPCError("RESOURCE_ALREADY_EXISTS", { status: 409 }),
    )
    deps.getSchema.mockResolvedValueOnce(createMatchingSchema(pending))
    deps.createRow.mockRejectedValueOnce(new TypeError("Failed to fetch"))

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.setConfig).not.toHaveBeenCalled()
    expect(deps.clearPendingNotebaseSave).not.toHaveBeenCalled()
  })

  it("saves a connected pending row when the logged-in account still owns the connection", async () => {
    const action = createConnectedAction()
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ summary: "A short summary" }],
      1_000,
    )
    const deps = createDeps({
      pending,
      config: createConfig(action),
      authenticated: true,
    })
    deps.getSchema.mockResolvedValueOnce(createConnectedSchema())

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.createRow).toHaveBeenCalledWith(
      {
        notebaseId: "notebase-1",
        data: {
          cells: {
            "column-summary": "A short summary",
          },
        },
      },
      { surface: "custom_action", isGuide: false },
    )
    expect(deps.reportNoteSave).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path: "after_login", noteCount: 1 }),
    )
    expect(deps.createRows).not.toHaveBeenCalled()
    expect(deps.createNotebase).not.toHaveBeenCalled()
    expect(deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
    expect(deps.openNotebasePage).toHaveBeenCalledWith("notebase-1")
    expect(deps.completeGuideDictionaryNotebase).not.toHaveBeenCalled()
  })

  it("batch-saves a connected pending save carrying multiple rows via createRows", async () => {
    const action = createConnectedAction()
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ summary: "First" }, { summary: "Second" }],
      1_000,
    )
    const deps = createDeps({
      pending,
      config: createConfig(action),
      authenticated: true,
    })
    deps.getSchema.mockResolvedValueOnce(createConnectedSchema())

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.createRow).not.toHaveBeenCalled()
    expect(deps.createRows).toHaveBeenCalledTimes(1)
    expect(deps.createRows).toHaveBeenCalledWith(
      {
        notebaseId: "notebase-1",
        rows: [{ cells: { "column-summary": "First" } }, { cells: { "column-summary": "Second" } }],
      },
      { surface: "custom_action", isGuide: false },
    )
    expect(deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
    expect(deps.openNotebasePage).toHaveBeenCalledWith("notebase-1")
  })

  // A card's trigger gives its note an id at the first press: a save that
  // follows the sign-in keeps it, so the next press of that trigger finds the
  // note there instead of making it again.
  describe("notes that came with ids of their own", () => {
    const IDS = ["0b1f6a54-8a3e-4c57-9d1b-2f4e6a7c8d90", "3d2c1b0a-1111-4222-8333-444455556666"]
    const exists = () => new ORPCError("RESOURCE_ALREADY_EXISTS", { status: 409 })

    function connectedPending(results: Array<Record<string, unknown>>) {
      const action = createConnectedAction()
      const pending = createPendingConnectedNotebaseSave(
        action,
        action.notebaseConnection!,
        results,
        1_000,
        { rowIds: IDS.slice(0, results.length) },
      )
      const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
      deps.getSchema.mockResolvedValueOnce(createConnectedSchema())
      return { pending, deps }
    }

    it("saves each note under its id", async () => {
      const one = connectedPending([{ summary: "First" }])
      await createNotebasePendingSaveProcessor(one.deps)("auth-cookie-change")
      expect(one.deps.createRow).toHaveBeenCalledExactlyOnceWith(
        { notebaseId: "notebase-1", data: { id: IDS[0], cells: { "column-summary": "First" } } },
        expect.anything(),
      )

      const two = connectedPending([{ summary: "First" }, { summary: "Second" }])
      await createNotebasePendingSaveProcessor(two.deps)("auth-cookie-change")
      expect(two.deps.createRows).toHaveBeenCalledExactlyOnceWith(
        {
          notebaseId: "notebase-1",
          rows: [
            { id: IDS[0], cells: { "column-summary": "First" } },
            { id: IDS[1], cells: { "column-summary": "Second" } },
          ],
        },
        expect.anything(),
      )
    })

    it("takes a note that is there already as saved, and saves the others of its batch", async () => {
      const one = connectedPending([{ summary: "First" }])
      one.deps.createRow.mockRejectedValueOnce(exists())
      await createNotebasePendingSaveProcessor(one.deps)("auth-cookie-change")
      expect(one.deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
      expect(one.deps.reportNoteSave).toHaveBeenCalledExactlyOnceWith(
        expect.not.objectContaining({ failureReason: expect.anything() }),
      )

      const two = connectedPending([{ summary: "First" }, { summary: "Second" }])
      two.deps.createRows.mockRejectedValueOnce(exists())
      two.deps.createRow.mockRejectedValueOnce(exists()).mockResolvedValueOnce({ txid: 1 })
      await createNotebasePendingSaveProcessor(two.deps)("auth-cookie-change")
      expect(
        two.deps.createRow.mock.calls.map(([input]) => (input as { data: { id: string } }).data.id),
      ).toEqual(IDS)
      expect(two.deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
      expect(two.deps.openNotebasePage).toHaveBeenCalledWith("notebase-1")
    })

    it("keeps the pending save when a note after the ones that are there cannot be sent", async () => {
      const { deps } = connectedPending([{ summary: "First" }, { summary: "Second" }])
      deps.createRows.mockRejectedValueOnce(exists())
      deps.createRow
        .mockRejectedValueOnce(exists())
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))

      await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

      // For the next try, which finds the first note there again.
      expect(deps.clearPendingNotebaseSave).not.toHaveBeenCalled()
      expect(deps.reportNoteSave).not.toHaveBeenCalled()
    })

    // The linked Notebase is not this account's: a new one is made for the
    // notes. Its answer may get lost like any other.
    it("asks for the same replacement Notebase on every try, and finds it there once made", async () => {
      const { deps } = connectedPending([{ summary: "First" }, { summary: "Second" }])
      deps.getSchema.mockReset()
      deps.listNotebases.mockResolvedValue([])
      deps.createNotebase.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      deps.getSchema.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      const run = createNotebasePendingSaveProcessor(deps)

      await run("auth-cookie-change")
      expect(deps.clearPendingNotebaseSave).not.toHaveBeenCalled()
      const [first] = deps.createNotebase.mock.calls[0]! as [NotebaseCreateInput]
      // Kept with the Notebase it asked for, for the next try, a restart of the worker included.
      const kept = deps.setPendingNotebaseSave.mock.calls.at(-1)![0] as PendingNotebaseSave
      expect(pendingNotebaseSaveSchema.parse(structuredClone(kept))).toEqual(kept)
      const columns = first.options?.initialColumns ?? []

      deps.getPendingNotebaseSave.mockResolvedValue(kept)
      deps.createNotebase.mockRejectedValueOnce(exists())
      deps.getSchema.mockImplementationOnce(async (id: string) => ({
        id,
        name: first.name,
        updatedAt: new Date(),
        notebaseColumns: columns.map((column, index) => ({
          id: column.id,
          notebaseId: id,
          name: column.name,
          config: column.config,
          position: index,
          isPrimary: index === 0,
          wrap: false,
          width: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      }))
      await run("auth-cookie-change")

      const [, second] = deps.createNotebase.mock.calls.map(
        ([input]) => input as NotebaseCreateInput,
      )
      expect(second!.id).toBe(first.id)
      expect(second!.options?.initialColumns).toEqual(columns)
      expect(deps.getSchema).toHaveBeenLastCalledWith(first.id)
      expect(deps.createRows).toHaveBeenLastCalledWith(
        { notebaseId: first.id, rows: IDS.map((id) => expect.objectContaining({ id })) },
        expect.anything(),
      )
      expect(deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
      expect(deps.openNotebasePage).toHaveBeenCalledWith(first.id)
    })

    it("gives notes that came without ids the same ones on every try of a replacement Notebase", async () => {
      const action = createConnectedAction()
      const pending = createPendingConnectedNotebaseSave(
        action,
        action.notebaseConnection!,
        [{ summary: "First" }],
        1_000,
      )
      const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
      deps.listNotebases.mockResolvedValue([])
      deps.createNotebase.mockRejectedValue(new TypeError("Failed to fetch"))
      deps.getSchema.mockRejectedValue(new TypeError("Failed to fetch"))
      const run = createNotebasePendingSaveProcessor(deps)

      await run("auth-cookie-change")
      deps.getPendingNotebaseSave.mockResolvedValue(
        deps.setPendingNotebaseSave.mock.calls.at(-1)![0],
      )
      await run("auth-cookie-change")

      const rowIds = deps.createNotebase.mock.calls.map(
        ([input]) => (input as NotebaseCreateInput).options?.initialRow?.id,
      )
      expect(rowIds[0]).toEqual(expect.any(String))
      expect(rowIds[1]).toBe(rowIds[0])
    })

    it("keeps the ids when the notes go into a replacement Notebase", async () => {
      const { deps } = connectedPending([{ summary: "First" }, { summary: "Second" }])
      deps.createRows.mockRejectedValueOnce(new ORPCError("NOT_FOUND", { status: 404 }))
      await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

      const [input] = deps.createNotebase.mock.calls[0]!
      const { initialRows } = (input as { options: { initialRows: Array<{ id: string }> } }).options
      expect(initialRows.map((row) => row.id)).toEqual(IDS)
    })
  })

  it("keeps fields set to don't save after the click when it refreshes the connection", async () => {
    const { action, config } = createConnectedBuiltInDictionaryConfig()
    const [field, skipped] = action.outputSchema
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ [field!.name]: "frog" }],
      1_000,
    )
    // While the save waits for login, the reader marks a field "don't save".
    const { builtInActions } = config.selectionToolbar
    builtInActions.dictionary.notebaseConnection = {
      ...builtInActions.dictionary.notebaseConnection!,
      skippedFieldIds: [skipped!.id],
    }
    const deps = createDeps({ pending, config, authenticated: true })
    deps.getSchema.mockResolvedValueOnce(createBuiltInConnectedSchema(action))

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.createRow).toHaveBeenCalledTimes(1)
    const nextConfig = deps.setConfig.mock.calls[0]?.[0] as Config
    expect(
      nextConfig.selectionToolbar.builtInActions.dictionary.notebaseConnection?.skippedFieldIds,
    ).toEqual([skipped!.id])
  })

  it("completes the guide Dictionary Notebase flow after connected pending row resume when guide metadata is present", async () => {
    const { action, config } = createConnectedBuiltInDictionaryConfig()
    const field = action.outputSchema[0]!
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ [field.name]: "frog" }],
      1_000,
      {
        guideDictionaryNotebaseTracking: {
          id: "tracking-1",
          actionId: "default-dictionary",
          sourceUrl: "https://readfrog.app/guide/step-4",
          startedAt: 1_000,
          expiresAt: 1_801_000,
        },
      },
    )
    const deps = createDeps({
      pending,
      config,
      authenticated: true,
    })
    deps.getSchema.mockResolvedValueOnce(createBuiltInConnectedSchema(action))

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.createRow).toHaveBeenCalledTimes(1)
    expect(deps.completeGuideDictionaryNotebase).toHaveBeenCalledWith({
      trackingId: "tracking-1",
      actionId: "default-dictionary",
      notebaseId: "notebase-1",
      sourceUrl: "https://readfrog.app/guide/step-4",
    })
  })

  it("creates a replacement Notebase for a connected pending save when the logged-in account differs", async () => {
    const action = createConnectedAction()
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ summary: "A short summary" }],
      1_000,
    )
    const deps = createDeps({
      pending,
      config: createConfig(action),
      authenticated: true,
    })
    deps.getAuthenticatedAccount.mockResolvedValueOnce({
      id: "user-2",
      name: "Other Reader",
      email: "other@example.com",
      image: null,
    })
    deps.listNotebases.mockResolvedValueOnce([])

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.createRow).not.toHaveBeenCalled()
    expect(deps.createNotebase).toHaveBeenCalledTimes(1)
    expect(deps.setConfig).toHaveBeenCalledTimes(1)

    const nextConfig = deps.setConfig.mock.calls[0]?.[0] as Config
    const nextConnection = nextConfig.selectionToolbar.customActions[0]?.notebaseConnection
    expect(nextConnection?.notebaseId).not.toBe("notebase-1")
    expect(nextConnection?.connectedAccount).toMatchObject({
      id: "user-2",
      email: "other@example.com",
    })
    expect(deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
    expect(deps.completeGuideDictionaryNotebase).not.toHaveBeenCalled()
  })

  it("carries guide metadata into connected pending replacement creates", async () => {
    const { action, config } = createConnectedBuiltInDictionaryConfig()
    const field = action.outputSchema[0]!
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ [field.name]: "frog" }],
      1_000,
      {
        guideDictionaryNotebaseTracking: {
          id: "tracking-1",
          actionId: "default-dictionary",
          sourceUrl: "https://readfrog.app/guide/step-4",
          startedAt: 1_000,
          expiresAt: 1_801_000,
        },
      },
    )
    const deps = createDeps({
      pending,
      config,
      authenticated: true,
    })
    deps.getAuthenticatedAccount.mockResolvedValueOnce({
      id: "user-2",
      name: "Other Reader",
      email: "other@example.com",
      image: null,
    })
    deps.listNotebases.mockResolvedValueOnce([])

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.createRow).not.toHaveBeenCalled()
    expect(deps.createNotebase).toHaveBeenCalledTimes(1)
    expect(deps.completeGuideDictionaryNotebase).toHaveBeenCalledWith({
      trackingId: "tracking-1",
      actionId: "default-dictionary",
      notebaseId: expect.any(String),
      sourceUrl: "https://readfrog.app/guide/step-4",
    })
  })
  it("sends and reports the note-suggestion source the user saved from", async () => {
    const action = createConnectedAction()
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ summary: "First" }, { summary: "Second" }],
      1_000,
      { saveSource: "note_suggestion" },
    )
    const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
    deps.getSchema.mockResolvedValueOnce(createConnectedSchema())

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.createRows).toHaveBeenCalledWith(expect.anything(), {
      surface: "note_suggestion",
      isGuide: false,
    })
    expect(deps.reportNoteSave).toHaveBeenCalledExactlyOnceWith({
      surface: "selection_toolbar",
      saveSource: "note_suggestion",
      isGuide: false,
      noteCount: 2,
      path: "after_login",
      startedAt: 1_000,
    })
  })

  it("reports a save started from video subtitles under that surface after login", async () => {
    const action = createConnectedAction()
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ summary: "First" }],
      1_000,
      { analyticsSurface: "video_subtitles" },
    )
    const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
    deps.getSchema.mockResolvedValueOnce(createConnectedSchema())

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.reportNoteSave).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ surface: "video_subtitles", path: "after_login" }),
    )
  })

  it("reports a pending save dropped for an error retrying cannot fix", async () => {
    const action = createAction()
    const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000)
    const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
    deps.createNotebase.mockRejectedValueOnce(
      new ORPCError("CELL_VALIDATION_FAILED", { status: 422 }),
    )

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
    expect(deps.reportNoteSave).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path: "after_login", failureReason: "validation" }),
    )
  })

  it("reports a created Notebase as saved even when the action can no longer be connected", async () => {
    const action = createAction()
    const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000)
    const config = createConfig(action)
    const configWithoutAction = cloneConfig(config)
    configWithoutAction.selectionToolbar.customActions = []
    const deps = createDeps({ pending, config, authenticated: true })
    // The action is deleted while the create is in flight.
    deps.getConfig.mockImplementation(async () =>
      deps.createNotebase.mock.calls.length > 0 ? configWithoutAction : config,
    )

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.createNotebase).toHaveBeenCalledTimes(1)
    expect(deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
    expect(deps.reportNoteSave).toHaveBeenCalledExactlyOnceWith(
      expect.not.objectContaining({ failureReason: expect.anything() }),
    )
  })

  it("reports a connected pending save dropped for mappings that no longer match", async () => {
    const action = createConnectedAction()
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ summary: "A short summary" }],
      1_000,
    )
    const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
    const schema = createConnectedSchema()
    deps.getSchema.mockResolvedValueOnce({
      ...schema,
      notebaseColumns: schema.notebaseColumns.map((column) => ({ ...column, id: "column-other" })),
    })

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.createRow).not.toHaveBeenCalled()
    expect(deps.openActionOptions).toHaveBeenCalledWith(action.id)
    expect(deps.reportNoteSave).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path: "after_login", failureReason: "validation" }),
    )
  })

  it("drops a connected pending save the server rejects a cell of without opening the mappings", async () => {
    const action = createConnectedAction()
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ summary: "A short summary" }],
      1_000,
    )
    const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
    deps.getSchema.mockResolvedValue(createConnectedSchema())
    deps.createRow.mockRejectedValue(new ORPCError("CELL_VALIDATION_FAILED", { status: 422 }))

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.clearPendingNotebaseSave).toHaveBeenCalledTimes(1)
    expect(deps.openActionOptions).not.toHaveBeenCalled()
    expect(deps.reportNoteSave).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path: "after_login", failureReason: "validation" }),
    )
  })

  it("reports a rejected connected row only once its pending save is cleared", async () => {
    const action = createConnectedAction()
    const pending = createPendingConnectedNotebaseSave(
      action,
      action.notebaseConnection!,
      [{ summary: "A short summary" }],
      1_000,
    )
    const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
    deps.getSchema.mockResolvedValue(createConnectedSchema())
    deps.createRow.mockRejectedValue(new ORPCError("CELL_VALIDATION_FAILED", { status: 422 }))
    deps.clearPendingNotebaseSave.mockRejectedValueOnce(new Error("storage busy"))
    const processPendingSave = createNotebasePendingSaveProcessor(deps)

    await processPendingSave("auth-cookie-change")
    expect(deps.reportNoteSave).not.toHaveBeenCalled()

    await processPendingSave("startup")
    expect(deps.reportNoteSave).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ failureReason: "validation" }),
    )
  })

  it("reports nothing while a pending save waits to be retried", async () => {
    const action = createAction()
    const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000)
    const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
    deps.createNotebase.mockRejectedValueOnce(new Error("network hiccup"))
    deps.getSchema.mockRejectedValueOnce(new Error("still offline"))

    await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

    expect(deps.clearPendingNotebaseSave).not.toHaveBeenCalled()
    expect(deps.reportNoteSave).not.toHaveBeenCalled()
  })

  describe("note origin", () => {
    const origin = {
      kind: "webpage",
      url: "https://example.com/article",
      title: "An article",
    } as const

    it("puts the origin on a new Notebase's first note", async () => {
      const action = createAction()
      const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000, {
        origin,
      })
      const deps = createDeps({ pending, config: createConfig(action), authenticated: true })

      await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

      const input = deps.createNotebase.mock.calls[0]?.[0]
      expect(input.options.initialRow).toEqual({
        id: pending.rows[0]!.id,
        cells: pending.rows[0]!.cells,
        origin,
      })
    })

    it("puts the origin on each of a new Notebase's first notes", async () => {
      const action = createAction()
      const pending = createPendingNotebaseSave(
        action,
        [{ summary: "First" }, { summary: "Second" }],
        1_000,
        { origin },
      )
      const deps = createDeps({ pending, config: createConfig(action), authenticated: true })

      await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

      const input = deps.createNotebase.mock.calls[0]?.[0]
      expect(input.options.initialRows).toHaveLength(2)
      for (const row of input.options.initialRows) {
        expect(row.origin).toEqual(origin)
      }
    })

    it("puts the origin on a connected pending row", async () => {
      const action = createConnectedAction()
      const pending = createPendingConnectedNotebaseSave(
        action,
        action.notebaseConnection!,
        [{ summary: "A short summary" }],
        1_000,
        { origin },
      )
      const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
      deps.getSchema.mockResolvedValueOnce(createConnectedSchema())

      await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

      expect(deps.createRow).toHaveBeenCalledWith(
        {
          notebaseId: "notebase-1",
          data: { cells: { "column-summary": "A short summary" }, origin },
        },
        { surface: "custom_action", isGuide: false },
      )
    })

    it("puts the origin on every connected pending row", async () => {
      const action = createConnectedAction()
      const pending = createPendingConnectedNotebaseSave(
        action,
        action.notebaseConnection!,
        [{ summary: "First" }, { summary: "Second" }],
        1_000,
        { origin },
      )
      const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
      deps.getSchema.mockResolvedValueOnce(createConnectedSchema())

      await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

      expect(deps.createRows).toHaveBeenCalledWith(
        {
          notebaseId: "notebase-1",
          rows: [
            { cells: { "column-summary": "First" }, origin },
            { cells: { "column-summary": "Second" }, origin },
          ],
        },
        { surface: "custom_action", isGuide: false },
      )
    })

    it("keeps the origin when a connected save falls back to a replacement Notebase", async () => {
      const action = createConnectedAction()
      const pending = createPendingConnectedNotebaseSave(
        action,
        action.notebaseConnection!,
        [{ summary: "A short summary" }],
        1_000,
        { origin },
      )
      const deps = createDeps({ pending, config: createConfig(action), authenticated: true })
      deps.listNotebases.mockResolvedValueOnce([])

      await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

      const input = deps.createNotebase.mock.calls[0]?.[0]
      expect(input.options.initialRow.origin).toEqual(origin)
    })

    it("sends no origin when the save has none", async () => {
      const action = createAction()
      const pending = createPendingNotebaseSave(action, [{ summary: "A short summary" }], 1_000)
      const deps = createDeps({ pending, config: createConfig(action), authenticated: true })

      await createNotebasePendingSaveProcessor(deps)("auth-cookie-change")

      const input = deps.createNotebase.mock.calls[0]?.[0]
      expect(input.options.initialRow).not.toHaveProperty("origin")
    })
  })
})

describe("setupNotebasePendingSaveProcessor", () => {
  // Safari calls cookies.onChanged listeners with no argument at all.
  it("retries on a sign-in cookie change, and ignores a change that comes with no details", async () => {
    const addCookieListener =
      vi.fn<(listener: (changeInfo?: Browser.cookies.CookieChangeInfo) => void) => void>()
    browser.cookies.onChanged.addListener = addCookieListener
    // Called once at the start of every run.
    const waitUntilReady = vi.fn<() => Promise<void>>(async () => {})
    setupNotebasePendingSaveProcessor(waitUntilReady)
    const onCookieChanged = addCookieListener.mock.calls[0]?.[0]
    if (!onCookieChanged) {
      throw new Error("Expected cookies.onChanged listener to be registered")
    }
    // Lets the startup run, which finds nothing pending, finish.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(waitUntilReady).toHaveBeenCalledOnce()

    expect(() => onCookieChanged(undefined)).not.toThrow()
    expect(waitUntilReady).toHaveBeenCalledOnce()

    onCookieChanged({
      cookie: {
        domain: `.${env.WXT_AUTH_COOKIE_DOMAINS[0]}`,
        name: "__Secure-better-auth.session_token",
      } as Browser.cookies.Cookie,
      removed: false,
      cause: "explicit",
    })
    expect(waitUntilReady).toHaveBeenCalledTimes(2)
    expect(onSessionCookiesChange).not.toHaveBeenCalled()
  })

  describe("in Safari", () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it("retries when the session cookies change", async () => {
      vi.stubEnv("BROWSER", "safari")
      browser.cookies.onChanged.addListener = vi.fn<(...args: unknown[]) => void>()
      const waitUntilReady = vi.fn<() => Promise<void>>(async () => {})
      setupNotebasePendingSaveProcessor(waitUntilReady)
      const onSessionChange = vi.mocked(onSessionCookiesChange).mock.calls.at(-1)?.[0]
      if (!onSessionChange) throw new Error("Expected a session cookie listener")
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(waitUntilReady).toHaveBeenCalledOnce()

      onSessionChange()
      expect(waitUntilReady).toHaveBeenCalledTimes(2)
    })
  })
})
