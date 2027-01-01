// @vitest-environment jsdom
import type { NotebaseGetSchemaOutput } from "@read-frog/api-contract"
import type { NoteOriginInput } from "@read-frog/definitions"
import type { SurfaceByFeature } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type {
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionNotebaseConnection,
} from "@/types/config/selection-toolbar"
import type { PendingCreateNotebaseSave } from "@/utils/notebase/pending-save"
import { ORPCError } from "@orpc/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { env } from "@/env"
import { ANKI_ORIGIN_FIELD_ID } from "@/types/config/connected-apps"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { formatUiList, i18n } from "@/utils/i18n"
import { layoutQueries, notebaseFindQuery } from "@/utils/layout-calls/queries"
import { sendMessage } from "@/utils/message"
import { buildConnectedAppRoute, buildCustomActionOptionsRoute } from "@/utils/navigation"
import { mapNotebaseField } from "@/utils/notebase/mapping"
import { orpcClient } from "@/utils/orpc/client"
import { SaveNoteButton } from "../save-note-button"
import { saveToNotebaseDialogAtom, unsettledCreates } from "../save-to-notebase-dialog-atom"
import { SaveToNotebaseDialogHost } from "../save-to-notebase-dialog-host"
import { useSaveToNotebase } from "../use-save-to-notebase"

const mockAuthState = vi.hoisted(() => ({
  session: {
    user: {
      id: "user-1",
      name: "Reader",
      email: "reader@example.com",
      image: null,
    },
  },
  isPending: false,
}))

const toastManagerMock = vi.hoisted(() => ({
  add: vi.fn<(...args: any[]) => any>(),
  close: vi.fn<(...args: any[]) => any>(),
}))

interface MaimemoStatus {
  connected: boolean
  connectedAt: Date | null
  scopes: string[]
}

const NOT_CONNECTED: MaimemoStatus = { connected: false, connectedAt: null, scopes: [] }
const maimemoStatusMock = vi.hoisted(() =>
  vi.fn<() => Promise<MaimemoStatus>>(async () => ({
    connected: false,
    connectedAt: null,
    scopes: [],
  })),
)

const notebaseRowCreateMock = vi.hoisted(() => vi.fn<(...args: any[]) => any>())
const notebaseRowCreateManyMock = vi.hoisted(() => vi.fn<(...args: any[]) => any>())
const guideTrackingMocks = vi.hoisted(() => ({
  canUseGuideDictionaryNotebaseTracking: vi.fn<(...args: any[]) => any>(),
  getActiveGuideDictionaryNotebaseTrackingForAction: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({
      data: mockAuthState.session,
      isPending: mockAuthState.isPending,
    }),
  },
}))

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/guide/dictionary-notebase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/guide/dictionary-notebase")>()

  return {
    ...actual,
    canUseGuideDictionaryNotebaseTracking: guideTrackingMocks.canUseGuideDictionaryNotebaseTracking,
    getActiveGuideDictionaryNotebaseTrackingForAction:
      guideTrackingMocks.getActiveGuideDictionaryNotebaseTrackingForAction,
  }
})

vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: toastManagerMock,
}))

vi.mock("@/utils/orpc/client", async () => ({
  orpc: {
    ...(await import("@/utils/layout-calls/__tests__/query-keys")).LAYOUT_QUERY_ORPC,
    maimemoConnection: {
      status: {
        queryOptions: (options: object) => ({ ...options, queryFn: () => maimemoStatusMock() }),
        queryKey: () => ["maimemoConnection", "status"],
        key: () => ["maimemoConnection"],
      },
    },
    notebase: {
      getSchema: {
        queryOptions: (options: unknown) => ({
          queryKey: ["notebase", "schema"],
          queryFn: vi.fn<(...args: any[]) => any>(),
          ...(options as object),
        }),
      },
      list: {
        key: () => ["notebase", "list"],
      },
    },
    srs: {
      scheduleStatusStats: {
        key: () => ["srs", "scheduleStatusStats"],
      },
    },
  },
  orpcClient: {
    notebase: {
      create: vi.fn<(...args: any[]) => any>(),
      getSchema: vi.fn<(...args: any[]) => any>(),
      list: vi.fn<(...args: any[]) => any>(),
    },
    notebaseRow: {
      create: notebaseRowCreateMock,
      createMany: notebaseRowCreateManyMock,
    },
  },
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

function createDictionaryAction(): SelectionToolbarCustomAction {
  return getBuiltInDictionaryAction(cloneConfig(DEFAULT_CONFIG).selectionToolbar)
}

function createConnectedDictionaryAction(): SelectionToolbarCustomAction {
  const action = createDictionaryAction()

  return {
    ...action,
    notebaseConnection: {
      notebaseId: "notebase-1",
      notebaseNameSnapshot: "Dictionary Notes",
      connectedAccount: {
        id: "user-1",
        name: "Reader",
        email: "reader@example.com",
        image: null,
      },
      mappings: action.outputSchema.map((field) => ({
        id: `mapping-${field.id}`,
        localFieldId: field.id,
        notebaseColumnId: `column-${field.id}`,
        notebaseColumnNameSnapshot: field.name,
      })),
    },
  }
}

function createSchema(columnId = "column-summary"): NotebaseGetSchemaOutput {
  return {
    id: "notebase-1",
    name: "Summarize Notes",
    updatedAt: new Date(),
    notebaseColumns: [
      {
        id: columnId,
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

function createSchemaForAction(action: SelectionToolbarCustomAction): NotebaseGetSchemaOutput {
  return {
    id: "notebase-1",
    name: "Dictionary Notes",
    updatedAt: new Date(),
    notebaseColumns: action.outputSchema.map((field, index) => ({
      id: `column-${field.id}`,
      notebaseId: "notebase-1",
      name: field.name,
      config:
        field.type === "number"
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

function getNoteSaveCompletions() {
  return vi
    .mocked(sendMessage)
    .mock.calls.filter(
      ([type, data]) =>
        type === "trackFeatureUsedEvent" &&
        (data as { action_id?: string }).action_id === "save_completed",
    )
    .map(([, data]) => data)
}

function renderButton(
  config: Config,
  action: SelectionToolbarCustomAction,
  {
    failed = false,
    surface = "selection_toolbar",
    getNoteOrigin,
    onSave,
  }: {
    failed?: boolean
    surface?: SurfaceByFeature["note_save"]
    getNoteOrigin?: () => NoteOriginInput | null
    onSave?: (outcome: string) => void
  } = {},
) {
  const store = createStore()
  store.set(configAtom, config)
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Infinity,
      },
    },
  })
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <SaveNoteButton
          action={action}
          failed={failed}
          isRunning={false}
          result={{ summary: "A short summary" }}
          surface={surface}
          getNoteOrigin={getNoteOrigin}
          onSave={onSave}
        />
        <SaveToNotebaseDialogHost />
      </Provider>
    </QueryClientProvider>,
  )
  return { ...rendered, store, queryClient }
}

// What the selection popover's review-due count is added up from, cached
// under the signed-in user: the notebases and their study queue counts.
const NOTEBASE_LIST_QUERY_KEY = ["notebase", "list", "user-1"]
const SCHEDULE_STATUS_STATS_QUERY_KEY = ["srs", "scheduleStatusStats", "user-1"]

function seedReviewDueCount(queryClient: QueryClient) {
  queryClient.setQueryData(NOTEBASE_LIST_QUERY_KEY, [])
  queryClient.setQueryData(SCHEDULE_STATUS_STATS_QUERY_KEY, {})
}

function isInvalidated(queryClient: QueryClient, queryKey: unknown[]) {
  return queryClient.getQueryState(queryKey)?.isInvalidated
}

function getStoredDictionaryConnection(store: ReturnType<typeof createStore>) {
  return store.get(configAtom).selectionToolbar.builtInActions.dictionary.notebaseConnection
}

describe("saveToNotebaseButton notebase availability", () => {
  beforeEach(async () => {
    // Config writes merge into what storage holds, so one test's connection
    // must not seed the next.
    await fakeBrowser.storage.local.clear()
    vi.clearAllMocks()
    unsettledCreates.clear()
    toastManagerMock.add.mockReset().mockReturnValue("toast-id")
    toastManagerMock.close.mockReset()
    notebaseRowCreateMock.mockReset()
    mockAuthState.session = {
      user: {
        id: "user-1",
        name: "Reader",
        email: "reader@example.com",
        image: null,
      },
    }
    mockAuthState.isPending = false
    const createResult = {
      txid: 1,
      notebase: {
        id: "notebase-1",
        userId: "user-1",
        name: "Summarize Notes",
        srsNewPerDay: -1,
        srsReviewsPerDay: -1,
        srsDesiredRetention: 0.9,
        srsEnableShortTerm: true,
        srsMaximumInterval: 36500,
        srsLearningSteps: ["1m" as const],
        srsRelearningSteps: ["10m" as const],
        srsLeechThreshold: 8,
        srsEnableFuzz: false,
        srsModelVersion: "FSRS-6" as const,
        srsWeights: null,
        srsSleepingAt: null,
        srsSleepSource: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
    }
    vi.mocked(orpcClient.notebase.create).mockResolvedValue(createResult)
    vi.mocked(orpcClient.notebase.list).mockResolvedValue([
      { id: "notebase-1", name: "Summarize Notes", srsSleepingAt: null },
    ])
    vi.mocked(orpcClient.notebase.getSchema).mockResolvedValue(createSchema())
    notebaseRowCreateMock.mockResolvedValue({ txid: 1 })
    vi.mocked(sendMessage).mockResolvedValue(undefined)
    guideTrackingMocks.canUseGuideDictionaryNotebaseTracking.mockReturnValue(false)
    guideTrackingMocks.getActiveGuideDictionaryNotebaseTrackingForAction.mockResolvedValue(null)
  })

  it("refreshes the notebases and counts the review-due tab adds up after creating a notebase and saving", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    const { queryClient } = renderButton(config, createAction())
    seedReviewDueCount(queryClient)

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))
    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseCreateAndSaveShort") }),
    )

    await waitFor(() => {
      expect(isInvalidated(queryClient, SCHEDULE_STATUS_STATS_QUERY_KEY)).toBe(true)
    })
    expect(isInvalidated(queryClient, NOTEBASE_LIST_QUERY_KEY)).toBe(true)
  })

  it("shows an upgrade action when creating a Notebase exceeds the note limit", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(
      new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 }),
    )
    renderButton(config, createAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))
    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseCreateAndSaveShort") }),
    )

    await waitFor(() => {
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: i18n.t("action.saveToNotebaseLimitExceeded"),
          actionProps: expect.objectContaining({
            children: i18n.t("action.upgrade"),
            onClick: expect.any(Function),
          }),
        }),
      )
    })

    const toastOptions = toastManagerMock.add.mock.calls[0]?.[0] as
      | { actionProps?: { onClick?: () => void } }
      | undefined
    toastOptions?.actionProps?.onClick?.()

    expect(toastManagerMock.close).toHaveBeenCalledWith("toast-id")
    expect(sendMessage).toHaveBeenCalledWith("openPage", {
      url: new URL(
        "/pricing?entry=extension_notebase_limit&feature=note_save",
        env.WXT_WEBSITE_URL,
      ).toString(),
      active: true,
    })
  })

  it("marks guide Dictionary Notebase complete after direct create-and-save with guide tracking", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    guideTrackingMocks.canUseGuideDictionaryNotebaseTracking.mockReturnValue(true)
    guideTrackingMocks.getActiveGuideDictionaryNotebaseTrackingForAction.mockResolvedValue({
      id: "tracking-1",
      actionId: "default-dictionary",
      sourceUrl: "https://readfrog.app/guide/step-4",
      startedAt: 1_000,
      expiresAt: 1_801_000,
    })
    const action = createDictionaryAction()
    renderButton(config, action)

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))
    await waitFor(() => {
      expect(screen.getByText(i18n.t("action.saveToNotebaseCreateTitle"))).toBeInTheDocument()
    })
    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseCreateAndSaveShort") }),
    )

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith("completeGuideDictionaryNotebase", {
        trackingId: "tracking-1",
        actionId: "default-dictionary",
        notebaseId: expect.any(String),
        sourceUrl: "https://readfrog.app/guide/step-4",
      })
    })
  })

  it("redirects logged-out users to home while the background save opens the notebase later", async () => {
    mockAuthState.session = null as unknown as typeof mockAuthState.session
    const config = cloneConfig(DEFAULT_CONFIG)
    renderButton(config, createAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))
    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseLoginAndCreate") }),
    )

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith(
        "openPage",
        expect.objectContaining({
          active: true,
        }),
      )
    })

    const openPageCall = vi
      .mocked(sendMessage)
      .mock.calls.find(([message]) => message === "openPage")
    expect(openPageCall).toBeDefined()
    const [, openPagePayload] = openPageCall as ["openPage", { url: string }]
    const loginUrl = new URL(openPagePayload.url)

    expect(loginUrl.pathname).toBe("/log-in")
    expect(loginUrl.searchParams.get("redirectTo")).toBe("/home")
    expect(loginUrl.searchParams.has("rfPending")).toBe(false)
  })

  it("keeps the connected save button enabled while logged out and opens the login-connected dialog", () => {
    mockAuthState.session = null as unknown as typeof mockAuthState.session
    const config = cloneConfig(DEFAULT_CONFIG)
    renderButton(config, createConnectedAction())

    const saveButton = screen.getByRole("button", { name: i18n.t("action.saveToNotebase") })
    expect(saveButton).toBeEnabled()

    fireEvent.click(saveButton)

    expect(screen.getByText(i18n.t("action.saveToNotebaseLoginConnectedTitle"))).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseLoginAndSave") }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseGoConfigure") }),
    ).toBeInTheDocument()
  })

  it("opens the create/connect dialog when the connected account differs from the logged-in account", async () => {
    mockAuthState.session = {
      user: {
        id: "user-2",
        name: "Other Reader",
        email: "other@example.com",
        image: null,
      },
    }
    const config = cloneConfig(DEFAULT_CONFIG)
    vi.mocked(orpcClient.notebase.list).mockResolvedValueOnce([])
    renderButton(config, createConnectedAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(
        screen.getByText(i18n.t("action.saveToNotebaseConnectionUnavailableTitle")),
      ).toBeInTheDocument()
    })
    expect(
      screen.getByText(i18n.t("action.saveToNotebaseAccountUnavailableDescription")),
    ).toBeInTheDocument()
    expect(screen.getByText("Reader (reader@example.com)")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseCreateAndSaveShort") }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseConnectExisting") }),
    ).toBeInTheDocument()
  })

  it("refreshes the notebases and counts the review-due tab adds up after a direct save, not after a failed one", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    notebaseRowCreateMock.mockRejectedValueOnce(new ORPCError("FORBIDDEN", { status: 403 }))
    const { queryClient } = renderButton(config, createConnectedAction())
    seedReviewDueCount(queryClient)
    const saveButton = screen.getByRole("button", { name: i18n.t("action.saveToNotebase") })

    fireEvent.click(saveButton)
    await waitFor(() => {
      expect(toastManagerMock.add).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }))
    })
    expect(isInvalidated(queryClient, SCHEDULE_STATUS_STATS_QUERY_KEY)).toBe(false)
    expect(isInvalidated(queryClient, NOTEBASE_LIST_QUERY_KEY)).toBe(false)

    fireEvent.click(saveButton)
    await waitFor(() => {
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({ type: "success" }),
      )
    })
    expect(isInvalidated(queryClient, SCHEDULE_STATUS_STATS_QUERY_KEY)).toBe(true)
    // The page's cached list may predate the connected notebase, and the count
    // only covers listed notebases.
    expect(isInvalidated(queryClient, NOTEBASE_LIST_QUERY_KEY)).toBe(true)
  })

  it("marks guide Dictionary Notebase complete after direct connected row save with guide tracking", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    guideTrackingMocks.canUseGuideDictionaryNotebaseTracking.mockReturnValue(true)
    guideTrackingMocks.getActiveGuideDictionaryNotebaseTrackingForAction.mockResolvedValue({
      id: "tracking-1",
      actionId: "default-dictionary",
      sourceUrl: "https://readfrog.app/guide/step-4",
      startedAt: 1_000,
      expiresAt: 1_801_000,
    })
    const action = createConnectedDictionaryAction()
    vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(createSchemaForAction(action))
    renderButton(config, action)

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(notebaseRowCreateMock).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith("completeGuideDictionaryNotebase", {
        trackingId: "tracking-1",
        actionId: "default-dictionary",
        notebaseId: "notebase-1",
        sourceUrl: "https://readfrog.app/guide/step-4",
      })
    })
  })

  it("sends the guide save context with the row and reports the save's steps", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    guideTrackingMocks.canUseGuideDictionaryNotebaseTracking.mockReturnValue(true)
    guideTrackingMocks.getActiveGuideDictionaryNotebaseTrackingForAction.mockResolvedValue({
      id: "tracking-1",
      actionId: "default-dictionary",
      sourceUrl: "https://readfrog.app/guide/step-4",
      startedAt: 1_000,
      expiresAt: 1_801_000,
    })
    const action = createConnectedDictionaryAction()
    vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(createSchemaForAction(action))
    renderButton(config, action)

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(notebaseRowCreateMock).toHaveBeenCalledWith(expect.anything(), {
        context: { analytics: { surface: "custom_action", isGuide: true } },
      })
    })
    expect(sendMessage).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      expect.objectContaining({
        feature: "note_save",
        action_id: "save_requested",
        save_source: "custom_action",
        note_count: 1,
      }),
    )
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith(
        "trackFeatureUsedEvent",
        expect.objectContaining({
          feature: "note_save",
          action_id: "save_completed",
          outcome: "success",
          path: "direct",
          is_guide: true,
        }),
      )
    })
  })

  it("reports a save from video subtitles under that surface", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    renderButton(config, createConnectedAction(), { surface: "video_subtitles" })

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith(
        "trackFeatureUsedEvent",
        expect.objectContaining({ action_id: "save_completed", surface: "video_subtitles" }),
      )
    })
    expect(sendMessage).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      expect.objectContaining({ action_id: "save_requested", surface: "video_subtitles" }),
    )
  })

  it("reports a rejected direct save with its failure reason", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    notebaseRowCreateMock.mockRejectedValueOnce(
      new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 }),
    )
    renderButton(config, createConnectedAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith(
        "trackFeatureUsedEvent",
        expect.objectContaining({
          feature: "note_save",
          action_id: "save_completed",
          outcome: "failure",
          failure_reason: "note_limit",
          path: "direct",
          is_guide: false,
        }),
      )
    })
  })

  it("reports a save that failed before the row write", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    vi.mocked(orpcClient.notebase.list).mockRejectedValueOnce(new TypeError("Failed to fetch"))
    renderButton(config, createConnectedAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith(
        "trackFeatureUsedEvent",
        expect.objectContaining({
          feature: "note_save",
          action_id: "save_completed",
          outcome: "failure",
          failure_reason: "network",
          path: "direct",
        }),
      )
    })
    expect(notebaseRowCreateMock).not.toHaveBeenCalled()
  })

  it("reports a create retried after a failure once, as the save that succeeded", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(new TypeError("Failed to fetch"))
    renderButton(config, createAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))
    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseCreateAndSaveShort") }),
    )
    await waitFor(() => expect(toastManagerMock.add).toHaveBeenCalled())
    fireEvent.click(
      await screen.findByRole("button", {
        name: i18n.t("action.saveToNotebaseCreateAndSaveShort"),
      }),
    )

    await waitFor(() => expect(orpcClient.notebase.create).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(getNoteSaveCompletions()).toHaveLength(1))
    expect(getNoteSaveCompletions()[0]).toMatchObject({
      outcome: "success",
      path: "create_notebase",
    })
  })

  it("reports the last create failure once the user leaves the dialog", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(
      new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 }),
    )
    renderButton(config, createAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))
    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseCreateAndSaveShort") }),
    )
    await waitFor(() => expect(orpcClient.notebase.create).toHaveBeenCalledTimes(1))
    expect(getNoteSaveCompletions()).toHaveLength(0)

    fireEvent.click(
      await screen.findByRole("button", { name: i18n.t("action.saveToNotebaseConnectExisting") }),
    )

    expect(getNoteSaveCompletions()).toEqual([
      expect.objectContaining({
        outcome: "failure",
        failure_reason: "note_limit",
        path: "create_notebase",
      }),
    ])
  })

  it("reports a create dialog a signed-in user leaves without trying as dismissed", () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    renderButton(config, createAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))
    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseConnectExisting") }),
    )

    expect(getNoteSaveCompletions()).toEqual([
      expect.objectContaining({ outcome: "failure", failure_reason: "dismissed" }),
    ])
  })

  it("does not mark guide complete for default Dictionary saves outside guide step 3", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    guideTrackingMocks.canUseGuideDictionaryNotebaseTracking.mockReturnValue(false)
    const action = createConnectedDictionaryAction()
    vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(createSchemaForAction(action))
    renderButton(config, action)

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(notebaseRowCreateMock).toHaveBeenCalledTimes(1)
    })
    expect(sendMessage).not.toHaveBeenCalledWith(
      "completeGuideDictionaryNotebase",
      expect.anything(),
    )
  })

  it("shows a Custom AI Actions toast action instead of disabling invalid mappings", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(createSchema("removed-column"))
    renderButton(config, createConnectedAction())

    const saveButton = screen.getByRole("button", { name: i18n.t("action.saveToNotebase") })
    expect(saveButton).toBeEnabled()
    fireEvent.click(saveButton)

    await waitFor(() => {
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: i18n.t("action.saveToNotebaseConnectionInvalid"),
          actionProps: expect.objectContaining({
            children: i18n.t("action.openCustomActions"),
            onClick: expect.any(Function),
          }),
        }),
      )
    })

    const toastOptions = toastManagerMock.add.mock.calls[0]?.[0] as
      | { actionProps?: { onClick?: () => void } }
      | undefined
    toastOptions?.actionProps?.onClick?.()

    expect(toastManagerMock.close).toHaveBeenCalledWith("toast-id")
    expect(sendMessage).toHaveBeenCalledWith("openOptionsPage", {
      route: "/custom-actions?actionId=action-1&tab=save&card=notebase",
    })
  })

  it("keeps the part of a failed run that streamed before the error out of the Notebase", () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    renderButton(config, createConnectedAction(), { failed: true })

    expect(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") })).toBeDisabled()
  })

  describe("undecided fields", () => {
    // Only the term is mapped, as on a connection that lost the rest.
    function createTermOnlyDictionaryAction() {
      const action = createConnectedDictionaryAction()
      action.notebaseConnection!.mappings = action.notebaseConnection!.mappings.slice(0, 1)
      return action
    }

    type WarningToast = {
      actionProps?: { onClick?: () => void }
    }

    async function saveAndGetWarning(action: SelectionToolbarCustomAction) {
      const config = cloneConfig(DEFAULT_CONFIG)
      vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(createSchemaForAction(action))
      const { store } = renderButton(config, action)
      fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))
      await waitFor(() => expect(toastManagerMock.add).toHaveBeenCalled())
      expect(notebaseRowCreateMock).toHaveBeenCalledTimes(1)
      return { store, toast: toastManagerMock.add.mock.calls[0]?.[0] as WarningToast }
    }

    it("names them again on the next save while they stay undecided", async () => {
      const action = createTermOnlyDictionaryAction()
      const undecidedNames = action.outputSchema.slice(1).map((field) => field.name)
      const { store } = await saveAndGetWarning(action)

      // The reader closes the toast without choosing, and saves again.
      vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(createSchemaForAction(action))
      fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

      await waitFor(() => expect(toastManagerMock.add).toHaveBeenCalledTimes(2))
      expect(toastManagerMock.add).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: "warning" }),
      )
      expect(vi.mocked(formatUiList)).toHaveBeenLastCalledWith(undecidedNames)
      expect(getStoredDictionaryConnection(store)?.skippedFieldIds).toBeUndefined()
    })

    it("marks them don't save from the toast", async () => {
      const action = createTermOnlyDictionaryAction()
      const undecidedIds = action.outputSchema.slice(1).map((field) => field.id)
      const { store, toast } = await saveAndGetWarning(action)

      toast.actionProps?.onClick?.()

      expect(toastManagerMock.close).toHaveBeenCalledWith("toast-id")
      await waitFor(() =>
        expect(getStoredDictionaryConnection(store)?.skippedFieldIds).toEqual(undecidedIds),
      )
      expect(getStoredDictionaryConnection(store)?.mappings).toHaveLength(1)
    })

    // Changes the connection after the save, as another options tab would.
    async function changeStoredConnectionAfterSave(
      store: ReturnType<typeof createStore>,
      update: (
        connection: SelectionToolbarCustomActionNotebaseConnection,
      ) => SelectionToolbarCustomActionNotebaseConnection,
    ) {
      const { selectionToolbar } = cloneConfig(store.get(configAtom))
      const dictionary = selectionToolbar.builtInActions.dictionary
      dictionary.notebaseConnection = update(dictionary.notebaseConnection!)
      await act(() => store.set(configFieldsAtomMap.selectionToolbar, selectionToolbar))
    }

    it("leaves a connection to another Notebase alone", async () => {
      const action = createTermOnlyDictionaryAction()
      const { store, toast } = await saveAndGetWarning(action)
      await changeStoredConnectionAfterSave(store, (connection) => ({
        ...connection,
        notebaseId: "notebase-2",
      }))
      const before = getStoredDictionaryConnection(store)

      toast.actionProps?.onClick?.()

      await act(async () => {})
      expect(getStoredDictionaryConnection(store)).toEqual(before)
    })

    it("does not skip a field mapped after the save", async () => {
      const action = createTermOnlyDictionaryAction()
      const [, phonetic, ...rest] = action.outputSchema
      const { store, toast } = await saveAndGetWarning(action)
      await changeStoredConnectionAfterSave(store, (connection) =>
        mapNotebaseField(connection, phonetic!.id, { id: "column-ipa", name: "IPA" }),
      )

      toast.actionProps?.onClick?.()

      await waitFor(() =>
        expect(getStoredDictionaryConnection(store)?.skippedFieldIds).toEqual(
          rest.map((field) => field.id),
        ),
      )
      expect(getStoredDictionaryConnection(store)?.mappings).toContainEqual(
        expect.objectContaining({ localFieldId: phonetic!.id, notebaseColumnId: "column-ipa" }),
      )
    })

    it.each([
      ["signed in", true],
      ["signed out", false],
    ])("says no field is saved when every field is skipped (%s)", async (_label, signedIn) => {
      if (!signedIn) {
        mockAuthState.session = null as unknown as typeof mockAuthState.session
      }
      const action = createConnectedDictionaryAction()
      action.notebaseConnection!.mappings = []
      action.notebaseConnection!.skippedFieldIds = action.outputSchema.map((field) => field.id)
      const config = cloneConfig(DEFAULT_CONFIG)
      renderButton(config, action)

      fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

      // Not "the connection is out of date", and no login for a save that
      // could not write anything.
      await waitFor(() =>
        expect(toastManagerMock.add).toHaveBeenCalledWith(
          expect.objectContaining({
            type: "error",
            title: i18n.t("action.saveToNotebaseNoFieldSaved"),
          }),
        ),
      )
      expect(screen.queryByText(i18n.t("action.saveToNotebaseLoginConnectedTitle"))).toBeNull()
      expect(orpcClient.notebase.getSchema).not.toHaveBeenCalled()
      expect(notebaseRowCreateMock).not.toHaveBeenCalled()
    })

    it("does not remind about skipped fields", async () => {
      const action = createTermOnlyDictionaryAction()
      action.notebaseConnection!.skippedFieldIds = action.outputSchema
        .slice(1)
        .map((field) => field.id)

      await saveAndGetWarning(action)

      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({ type: "success", title: i18n.t("action.saveToNotebaseSuccess") }),
      )
    })
  })

  it("blames the answer, not the connection, when the server rejects a cell", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    notebaseRowCreateMock.mockRejectedValueOnce(
      new ORPCError("CELL_VALIDATION_FAILED", { status: 422 }),
    )
    renderButton(config, createConnectedAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(toastManagerMock.add).toHaveBeenCalledWith({
        type: "error",
        title: i18n.t("action.saveToNotebaseInvalidContent"),
      })
    })
  })

  it("shows an access denied toast for generic Notebase permission errors", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    notebaseRowCreateMock.mockRejectedValueOnce(new ORPCError("FORBIDDEN", { status: 403 }))
    renderButton(config, createConnectedAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(toastManagerMock.add).toHaveBeenCalledWith({
        type: "error",
        title: i18n.t("action.saveToNotebaseAccessDenied"),
      })
    })
  })

  it("shows an upgrade action when the backend rejects the save for quota", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    notebaseRowCreateMock.mockRejectedValueOnce(
      new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 }),
    )
    renderButton(config, createConnectedAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: i18n.t("action.saveToNotebaseLimitExceeded"),
          actionProps: expect.objectContaining({
            children: i18n.t("action.upgrade"),
            onClick: expect.any(Function),
          }),
        }),
      )
    })

    const toastOptions = toastManagerMock.add.mock.calls[0]?.[0] as
      | { actionProps?: { onClick?: () => void } }
      | undefined
    toastOptions?.actionProps?.onClick?.()

    expect(toastManagerMock.close).toHaveBeenCalledWith("toast-id")
    expect(sendMessage).toHaveBeenCalledWith("openPage", {
      url: new URL(
        "/pricing?entry=extension_notebase_limit&feature=note_save",
        env.WXT_WEBSITE_URL,
      ).toString(),
      active: true,
    })
  })

  describe("note origin", () => {
    const origin: NoteOriginInput = {
      kind: "webpage",
      url: "https://example.com/article",
      title: "An article",
    }

    function SaveManyButton({ getNoteOrigin }: { getNoteOrigin: () => NoteOriginInput | null }) {
      const { save } = useSaveToNotebase()
      return (
        <button
          type="button"
          onClick={() =>
            void save({
              action: createConnectedAction(),
              results: [{ summary: "First" }, { summary: "Second" }],
              analyticsSource: "note_suggestion",
              origin: getNoteOrigin(),
            })
          }
        >
          Save many
        </button>
      )
    }

    it("sends the origin with a direct save", async () => {
      const config = cloneConfig(DEFAULT_CONFIG)
      const getNoteOrigin = vi.fn<() => NoteOriginInput | null>(() => origin)
      renderButton(config, createConnectedAction(), { getNoteOrigin })

      fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

      await waitFor(() => {
        expect(notebaseRowCreateMock).toHaveBeenCalledWith(
          {
            notebaseId: "notebase-1",
            data: { cells: { "column-summary": "A short summary" }, origin },
          },
          expect.anything(),
        )
      })
      // Read once, when the click starts the save.
      expect(getNoteOrigin).toHaveBeenCalledTimes(1)
    })

    it("sends no origin when the page has none", async () => {
      const config = cloneConfig(DEFAULT_CONFIG)
      renderButton(config, createConnectedAction(), { getNoteOrigin: () => null })

      fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

      await waitFor(() => expect(notebaseRowCreateMock).toHaveBeenCalledTimes(1))
      expect(notebaseRowCreateMock.mock.calls[0]?.[0].data).not.toHaveProperty("origin")
    })

    // A card's own triggers say what was saved: the toast would cover them.
    it("says nothing of a quiet save that went in, and still says why one did not", async () => {
      const config = cloneConfig(DEFAULT_CONFIG)
      notebaseRowCreateManyMock.mockResolvedValueOnce({ txid: 1 })
      function QuietSaveButton() {
        const { save } = useSaveToNotebase()
        return (
          <button
            type="button"
            onClick={() =>
              void save({
                action: createConnectedAction(),
                results: [{ summary: "First" }, { summary: "Second" }],
                quiet: true,
              })
            }
          >
            Save quietly
          </button>
        )
      }
      const store = createStore()
      store.set(configAtom, config)
      render(
        <QueryClientProvider client={new QueryClient()}>
          <Provider store={store}>
            <QuietSaveButton />
          </Provider>
        </QueryClientProvider>,
      )

      fireEvent.click(screen.getByRole("button", { name: "Save quietly" }))
      await waitFor(() => expect(notebaseRowCreateManyMock).toHaveBeenCalledTimes(1))
      await act(async () => {})
      expect(toastManagerMock.add).not.toHaveBeenCalled()

      notebaseRowCreateManyMock.mockRejectedValueOnce(new Error("offline"))
      fireEvent.click(screen.getByRole("button", { name: "Save quietly" }))
      await waitFor(() =>
        expect(toastManagerMock.add).toHaveBeenCalledWith(
          expect.objectContaining({ type: "error", title: i18n.t("action.saveToNotebaseFailed") }),
        ),
      )
    })

    it("puts the origin on every note of a batch save", async () => {
      const config = cloneConfig(DEFAULT_CONFIG)
      notebaseRowCreateManyMock.mockResolvedValue({ txid: 1 })
      const store = createStore()
      store.set(configAtom, config)
      render(
        <QueryClientProvider client={new QueryClient()}>
          <Provider store={store}>
            <SaveManyButton getNoteOrigin={() => origin} />
          </Provider>
        </QueryClientProvider>,
      )

      fireEvent.click(screen.getByRole("button", { name: "Save many" }))

      await waitFor(() => {
        expect(notebaseRowCreateManyMock).toHaveBeenCalledWith(
          {
            notebaseId: "notebase-1",
            rows: [
              { cells: { "column-summary": "First" }, origin },
              { cells: { "column-summary": "Second" }, origin },
            ],
          },
          expect.anything(),
        )
      })
    })

    it("keeps the origin in the pending save of a create-or-connect dialog", () => {
      const config = cloneConfig(DEFAULT_CONFIG)
      const { store } = renderButton(config, createAction(), { getNoteOrigin: () => origin })

      fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

      const dialog = store.get(saveToNotebaseDialogAtom)
      expect(dialog.open && dialog.pendingNotebaseSave.origin).toEqual(origin)
    })

    it("keeps the origin in the pending save of a signed-out connected save", () => {
      mockAuthState.session = null as unknown as typeof mockAuthState.session
      const config = cloneConfig(DEFAULT_CONFIG)
      const { store } = renderButton(config, createConnectedAction(), {
        getNoteOrigin: () => origin,
      })

      fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

      const dialog = store.get(saveToNotebaseDialogAtom)
      expect(dialog.open && dialog.pendingNotebaseSave.kind).toBe("save_to_connected_notebase")
      expect(dialog.open && dialog.pendingNotebaseSave.origin).toEqual(origin)
    })
  })

  /** Saves through one hook, as a card whose layout saves for several actions does. */
  function renderSaves(
    saves: Record<string, Parameters<ReturnType<typeof useSaveToNotebase>["save"]>[0]>,
  ) {
    const outcomes: string[] = []
    function SaveButtons() {
      const { save } = useSaveToNotebase()
      return Object.entries(saves).map(([name, request]) => (
        <button
          key={name}
          type="button"
          onClick={() => void save(request).then((outcome) => outcomes.push(outcome))}
        >
          {name}
        </button>
      ))
    }
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    const queryClient = new QueryClient()
    const tree = () => (
      <QueryClientProvider client={queryClient}>
        <Provider store={store}>
          <SaveButtons />
          <SaveToNotebaseDialogHost />
        </Provider>
      </QueryClientProvider>
    )
    const view = render(tree())
    const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
    /** Draws again, as the page does once the session it reads has changed. */
    const redraw = () => view.rerender(tree())
    return { store, outcomes, press, redraw }
  }

  // A layout's trigger fixes its note's id at the first press, and saves
  // under it on every later try.
  describe("notes that come with ids of their own", () => {
    const exists = () => new ORPCError("RESOURCE_ALREADY_EXISTS", { status: 409 })
    const FIRST = { summary: "First" }
    const SECOND = { summary: "Second" }
    let ids: [string, string]

    beforeEach(() => {
      notebaseRowCreateManyMock.mockReset().mockResolvedValue({ txid: 1 })
      // New for every test: the page remembers the ones it saved.
      ids = [crypto.randomUUID(), crypto.randomUUID()]
    })

    it("sends them with a direct save", async () => {
      const { outcomes, press } = renderSaves({
        "Save one": { action: createConnectedAction(), results: [FIRST], rowIds: [ids[0]] },
        "Save two": { action: createConnectedAction(), results: [FIRST, SECOND], rowIds: ids },
      })

      press("Save one")
      await waitFor(() => expect(outcomes).toEqual(["saved"]))
      expect(notebaseRowCreateMock).toHaveBeenCalledExactlyOnceWith(
        { notebaseId: "notebase-1", data: { id: ids[0], cells: { "column-summary": "First" } } },
        expect.anything(),
      )

      press("Save two")
      await waitFor(() => expect(outcomes).toEqual(["saved", "saved"]))
      expect(notebaseRowCreateManyMock).toHaveBeenCalledExactlyOnceWith(
        {
          notebaseId: "notebase-1",
          rows: [
            { id: ids[0], cells: { "column-summary": "First" } },
            { id: ids[1], cells: { "column-summary": "Second" } },
          ],
        },
        expect.anything(),
      )
    })

    it("counts a note that is there already as saved: it went in on a try whose answer got lost", async () => {
      const { outcomes, press } = renderSaves({
        "Save one": { action: createConnectedAction(), results: [FIRST], rowIds: [ids[0]] },
        "Save two": { action: createConnectedAction(), results: [FIRST, SECOND], rowIds: ids },
      })

      notebaseRowCreateMock.mockRejectedValueOnce(exists())
      press("Save one")
      await waitFor(() => expect(outcomes).toEqual(["saved"]))

      // Together they are refused as one, so each goes again by its own id.
      notebaseRowCreateManyMock.mockRejectedValueOnce(exists())
      notebaseRowCreateMock.mockReset().mockRejectedValueOnce(exists()).mockResolvedValue({})
      press("Save two")
      await waitFor(() => expect(outcomes).toEqual(["saved", "saved"]))
      expect(notebaseRowCreateMock.mock.calls.map(([input]) => input.data.id)).toEqual(ids)
      expect(toastManagerMock.add).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "error" }),
      )
    })

    it("still fails when a note that is not there cannot go in", async () => {
      const { outcomes, press } = renderSaves({
        "Save two": { action: createConnectedAction(), results: [FIRST, SECOND], rowIds: ids },
      })
      notebaseRowCreateManyMock.mockRejectedValueOnce(exists())
      notebaseRowCreateMock
        .mockReset()
        .mockRejectedValueOnce(exists())
        .mockRejectedValueOnce(new ORPCError("CELL_VALIDATION_FAILED", { status: 422 }))

      press("Save two")

      await waitFor(() => expect(outcomes).toEqual(["failed"]))
      expect(toastManagerMock.add).toHaveBeenCalledWith({
        type: "error",
        title: i18n.t("action.saveToNotebaseInvalidContent"),
      })
      // The one that is in is known as saved all the same: its trigger says so.
      expect(ids.map((id) => layoutQueries.isSaved(id))).toEqual([true, false])
    })

    it("says which went in when the note limit keeps the rest out", async () => {
      const { outcomes, press } = renderSaves({
        "Save two": { action: createConnectedAction(), results: [FIRST, SECOND], rowIds: ids },
      })
      notebaseRowCreateManyMock.mockRejectedValueOnce(exists())
      notebaseRowCreateMock
        .mockReset()
        .mockRejectedValueOnce(exists())
        .mockRejectedValueOnce(new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 }))

      press("Save two")

      await waitFor(() => expect(outcomes).toEqual(["failed"]))
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({ title: i18n.t("action.saveToNotebaseLimitExceeded") }),
      )
      expect(ids.map((id) => layoutQueries.isSaved(id))).toEqual([true, false])
    })

    it("gives them to the notes of the Notebase a dialog makes", () => {
      const { store, press } = renderSaves({
        "Save two": { action: createAction(), results: [FIRST, SECOND], rowIds: ids },
      })

      press("Save two")

      const dialog = store.get(saveToNotebaseDialogAtom)
      expect(
        dialog.open &&
          dialog.pendingNotebaseSave.kind === "create_notebase" &&
          dialog.pendingNotebaseSave.rows.map((row) => row.id),
      ).toEqual(ids)
    })

    it("keeps them in a save that waits for a sign-in", () => {
      mockAuthState.session = null as unknown as typeof mockAuthState.session
      const { store, press } = renderSaves({
        "Save two": { action: createConnectedAction(), results: [FIRST, SECOND], rowIds: ids },
      })

      press("Save two")

      const dialog = store.get(saveToNotebaseDialogAtom)
      expect(
        dialog.open &&
          dialog.pendingNotebaseSave.kind === "save_to_connected_notebase" &&
          dialog.pendingNotebaseSave.rowIds,
      ).toEqual(ids)
    })

    // A card's lookups ("saved before?") are kept for a while: whatever saves
    // a note has them asked again.
    it("has the page's cards read the Notebase again once notes went into it", async () => {
      const read = vi.fn<() => Promise<string>>(async () => "read")
      const readAgain = () =>
        layoutQueries.client.query({
          ...notebaseFindQuery("reader", { notebaseId: "notebase-1", values: ["words"] }),
          queryFn: read,
        })
      await readAgain()
      const { outcomes, press } = renderSaves({
        "Save one": { action: createConnectedAction(), results: [FIRST], rowIds: [ids[0]] },
        "Save without an id": { action: createConnectedAction(), results: [SECOND] },
      })

      notebaseRowCreateMock.mockRejectedValueOnce(new Error("offline"))
      press("Save one")
      await waitFor(() => expect(outcomes).toEqual(["failed"]))
      await readAgain()
      expect(read).toHaveBeenCalledTimes(1)
      expect(layoutQueries.isSaved(ids[0])).toBe(false)

      press("Save one")
      await waitFor(() => expect(outcomes).toEqual(["failed", "saved"]))
      await readAgain()
      expect(read).toHaveBeenCalledTimes(2)
      expect(layoutQueries.isSaved(ids[0])).toBe(true)

      // The save button below a card gives no ids, and counts all the same.
      press("Save without an id")
      await waitFor(() => expect(outcomes).toEqual(["failed", "saved", "saved"]))
      await readAgain()
      expect(read).toHaveBeenCalledTimes(3)
    })

    it("knows the notes the dialog saved into the Notebase it made", async () => {
      const { store, press } = renderSaves({
        "Save two": { action: createAction(), results: [FIRST, SECOND], rowIds: ids },
      })
      press("Save two")
      expect(layoutQueries.isSaved(ids[0])).toBe(false)

      fireEvent.click(
        screen.getByRole("button", { name: i18n.t("action.saveToNotebaseCreateAndSaveShort") }),
      )

      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))
      expect(ids.map((id) => layoutQueries.isSaved(id))).toEqual([true, true])
    })
  })

  // "Create and save" makes the Notebase with the notes in it, in one request.
  // When its answer is lost the Notebase is there, and the dialog was not told.
  describe("a create whose answer got lost", () => {
    const exists = () => new ORPCError("RESOURCE_ALREADY_EXISTS", { status: 409 })
    const offline = () => new TypeError("Failed to fetch")
    const createAndSave = () =>
      fireEvent.click(
        screen.getByRole("button", { name: i18n.t("action.saveToNotebaseCreateAndSaveShort") }),
      )
    let ids: [string, string]

    beforeEach(() => {
      ids = [crypto.randomUUID(), crypto.randomUUID()]
      notebaseRowCreateManyMock.mockReset().mockResolvedValue({ txid: 1 })
    })

    function pendingCreate(store: ReturnType<typeof createStore>): PendingCreateNotebaseSave {
      const dialog = store.get(saveToNotebaseDialogAtom)
      if (!dialog.open || dialog.pendingNotebaseSave.kind !== "create_notebase") {
        throw new Error("no create dialog is open")
      }
      return dialog.pendingNotebaseSave
    }

    /** The Notebase a pending create asks for, as the server has it once made. */
    function madeSchema(pending: PendingCreateNotebaseSave): NotebaseGetSchemaOutput {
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

    function openDialog() {
      const term = createDictionaryAction().outputSchema[0]!.name
      const view = renderSaves({
        "Save two": { action: createDictionaryAction(), results: [{}, {}], rowIds: ids },
        "Save one": { action: createDictionaryAction(), results: [{}], rowIds: [ids[1]] },
        // As the card's own save button: its notes come without ids.
        "Save plain": { action: createDictionaryAction(), results: [{ [term]: "cite" }] },
        "Save another": { action: createDictionaryAction(), results: [{ [term]: "trust" }] },
      })
      view.press("Save two")
      return { ...view, pending: pendingCreate(view.store) }
    }

    /** The dialog's create fails with nothing learned of it, and the dialog is closed. */
    async function loseAnswerAndClose(store: ReturnType<typeof createStore>) {
      vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(offline())
      vi.mocked(orpcClient.notebase.getSchema).mockRejectedValueOnce(offline())
      createAndSave()
      await waitFor(() => expect(toastManagerMock.add).toHaveBeenCalled())
      act(() => store.set(saveToNotebaseDialogAtom, { open: false }))
      toastManagerMock.add.mockClear()
    }

    it("looks for the Notebase, and takes the save as done when it is there", async () => {
      const { store, pending } = openDialog()
      vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(offline())
      vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(madeSchema(pending))
      // The notes are in it: they came with the Notebase.
      notebaseRowCreateManyMock.mockRejectedValueOnce(exists())
      notebaseRowCreateMock.mockRejectedValue(exists())

      createAndSave()

      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))
      expect(orpcClient.notebase.getSchema).toHaveBeenCalledWith({ id: pending.notebaseId })
      expect(getStoredDictionaryConnection(store)?.notebaseId).toBe(pending.notebaseId)
      expect(ids.map((id) => layoutQueries.isSaved(id))).toEqual([true, true])
      expect(toastManagerMock.add).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "error" }),
      )
    })

    it("finds it on the next try in the same dialog, when it could not be looked for", async () => {
      const { store, pending } = openDialog()
      vi.mocked(orpcClient.notebase.create)
        .mockRejectedValueOnce(offline())
        .mockRejectedValueOnce(exists())
      vi.mocked(orpcClient.notebase.getSchema)
        .mockRejectedValueOnce(offline())
        .mockResolvedValueOnce(madeSchema(pending))

      createAndSave()
      await waitFor(() =>
        expect(toastManagerMock.add).toHaveBeenCalledWith(
          expect.objectContaining({ type: "error", title: i18n.t("action.saveToNotebaseFailed") }),
        ),
      )
      expect(store.get(saveToNotebaseDialogAtom).open).toBe(true)

      createAndSave()
      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))
      expect(vi.mocked(orpcClient.notebase.create).mock.calls.map(([input]) => input.id)).toEqual([
        pending.notebaseId,
        pending.notebaseId,
      ])
      expect(getStoredDictionaryConnection(store)?.notebaseId).toBe(pending.notebaseId)
    })

    it("asks for the same Notebase when the dialog is opened again, and puts in the notes it lacks", async () => {
      const { store, press, pending } = openDialog()
      vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(offline())
      vi.mocked(orpcClient.notebase.getSchema).mockRejectedValueOnce(offline())
      createAndSave()
      await waitFor(() => expect(toastManagerMock.add).toHaveBeenCalled())
      act(() => store.set(saveToNotebaseDialogAtom, { open: false }))

      // Another press, of one note this time: the same Notebase and columns.
      press("Save one")
      const again = pendingCreate(store)
      expect(again.notebaseId).toBe(pending.notebaseId)
      expect(again.columns).toEqual(pending.columns)
      expect(again.rows.map((row) => row.id)).toEqual([ids[1]])

      vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(exists())
      vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(madeSchema(pending))
      createAndSave()
      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))
      // Under its id, which leaves a note the Notebase holds as it is.
      expect(notebaseRowCreateMock).toHaveBeenCalledExactlyOnceWith(
        { notebaseId: pending.notebaseId, data: expect.objectContaining({ id: ids[1] }) },
        expect.anything(),
      )
      expect(layoutQueries.isSaved(ids[1])).toBe(true)

      // That create went through: a dialog after it makes a Notebase of its own.
      const { selectionToolbar } = cloneConfig(store.get(configAtom))
      delete selectionToolbar.builtInActions.dictionary.notebaseConnection
      await act(() => store.set(configFieldsAtomMap.selectionToolbar, selectionToolbar))
      press("Save one")
      expect(pendingCreate(store).notebaseId).not.toBe(pending.notebaseId)
    })

    it("stays open when a note the Notebase lacks cannot go in, and asks for the same Notebase again", async () => {
      const { store, pending } = openDialog()
      vi.mocked(orpcClient.notebase.create).mockRejectedValue(exists())
      vi.mocked(orpcClient.notebase.getSchema).mockResolvedValue(madeSchema(pending))
      notebaseRowCreateManyMock.mockRejectedValueOnce(
        new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 }),
      )

      createAndSave()

      await waitFor(() =>
        expect(toastManagerMock.add).toHaveBeenCalledWith(
          expect.objectContaining({ title: i18n.t("action.saveToNotebaseLimitExceeded") }),
        ),
      )
      expect(store.get(saveToNotebaseDialogAtom).open).toBe(true)
      expect(getStoredDictionaryConnection(store)).toBeUndefined()
      expect(ids.map((id) => layoutQueries.isSaved(id))).toEqual([false, false])

      // One of the two is there, the other still has no room: the page learns of the first.
      notebaseRowCreateManyMock.mockRejectedValueOnce(exists())
      notebaseRowCreateMock
        .mockRejectedValueOnce(exists())
        .mockRejectedValueOnce(new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 }))
      toastManagerMock.add.mockClear()
      createAndSave()
      await waitFor(() => expect(toastManagerMock.add).toHaveBeenCalled())
      expect(ids.map((id) => layoutQueries.isSaved(id))).toEqual([true, false])
      expect(store.get(saveToNotebaseDialogAtom).open).toBe(true)

      // With room again, the same dialog puts them in.
      createAndSave()
      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))
      expect(notebaseRowCreateManyMock).toHaveBeenLastCalledWith(
        { notebaseId: pending.notebaseId, rows: ids.map((id) => expect.objectContaining({ id })) },
        expect.anything(),
      )
      expect(getStoredDictionaryConnection(store)?.notebaseId).toBe(pending.notebaseId)
    })

    // The card's own save button gives its notes no ids: asked again for the
    // same Notebase, a note that says the same is the same note.
    it("keeps the id of a note without one when it is asked for again, so it is not put in twice", async () => {
      const { store, press } = openDialog()
      act(() => store.set(saveToNotebaseDialogAtom, { open: false }))
      press("Save plain")
      const first = pendingCreate(store)
      await loseAnswerAndClose(store)

      press("Save plain")
      const again = pendingCreate(store)
      expect(again.notebaseId).toBe(first.notebaseId)
      expect(again.rows.map((row) => row.id)).toEqual(first.rows.map((row) => row.id))

      vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(exists())
      vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(madeSchema(first))
      notebaseRowCreateMock.mockRejectedValueOnce(exists())
      createAndSave()
      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))
      expect(notebaseRowCreateMock).toHaveBeenCalledExactlyOnceWith(
        { notebaseId: first.notebaseId, data: expect.objectContaining({ id: first.rows[0]!.id }) },
        expect.anything(),
      )
    })

    it("gives a note that says something else an id of its own", async () => {
      const { store, press } = openDialog()
      act(() => store.set(saveToNotebaseDialogAtom, { open: false }))
      press("Save plain")
      const first = pendingCreate(store)
      await loseAnswerAndClose(store)

      press("Save another")
      const other = pendingCreate(store)
      expect(other.notebaseId).toBe(first.notebaseId)
      expect(other.rows[0]!.id).not.toBe(first.rows[0]!.id)
    })

    // Kept for good, it would fail every later create of the action on this page.
    it("forgets the Notebase it asked for once the server knows none of this account, or one with other fields", async () => {
      const { store, press, pending } = openDialog()
      vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(exists())
      vi.mocked(orpcClient.notebase.getSchema).mockRejectedValueOnce(
        new ORPCError("NOT_FOUND", { status: 404 }),
      )
      createAndSave()
      await waitFor(() => expect(toastManagerMock.add).toHaveBeenCalled())
      act(() => store.set(saveToNotebaseDialogAtom, { open: false }))

      press("Save two")
      const second = pendingCreate(store)
      expect(second.notebaseId).not.toBe(pending.notebaseId)

      // There, and changed since: a field was renamed on the website.
      toastManagerMock.add.mockClear()
      const renamed = madeSchema(second)
      renamed.notebaseColumns[0]!.name = "Renamed"
      vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(exists())
      vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(renamed)
      createAndSave()
      await waitFor(() => expect(toastManagerMock.add).toHaveBeenCalled())
      act(() => store.set(saveToNotebaseDialogAtom, { open: false }))

      press("Save two")
      expect(pendingCreate(store).notebaseId).not.toBe(second.notebaseId)
    })

    it("keeps what one account asked for out of the next account's dialog", async () => {
      const { store, press, redraw, pending } = openDialog()
      await loseAnswerAndClose(store)

      mockAuthState.session = {
        user: { id: "user-2", name: "Other", email: "other@example.com", image: null },
      }
      redraw()
      press("Save two")
      expect(pendingCreate(store).notebaseId).not.toBe(pending.notebaseId)

      // Back on the first account, its Notebase is asked for again.
      act(() => store.set(saveToNotebaseDialogAtom, { open: false }))
      mockAuthState.session.user.id = "user-1"
      redraw()
      press("Save two")
      expect(pendingCreate(store).notebaseId).toBe(pending.notebaseId)
    })

    // The background has no time limit for a request, and the dialog cannot
    // be closed while it saves.
    it("stops waiting after half a minute: says so, can be closed, and still finds the Notebase on the next try", async () => {
      const wait = globalThis.setTimeout
      const waits: number[] = []
      vi.spyOn(globalThis, "setTimeout").mockImplementation(((
        handler: () => void,
        delay?: number,
        ...rest: unknown[]
      ) => {
        if (delay === 30_000) waits.push(delay)
        return wait(handler, delay === 30_000 ? 0 : delay, ...rest)
      }) as typeof setTimeout)
      const { store, press, pending } = openDialog()
      vi.mocked(orpcClient.notebase.create).mockReturnValueOnce(new Promise(() => {}) as never)

      createAndSave()
      await waitFor(() =>
        expect(toastManagerMock.add).toHaveBeenCalledWith({
          type: "error",
          title: i18n.t("action.saveToNotebaseFailed"),
          description: i18n.t("action.saveToNotebaseNoAnswer"),
        }),
      )
      expect(waits).toEqual([30_000])
      vi.mocked(globalThis.setTimeout).mockRestore()
      expect(store.get(saveToNotebaseDialogAtom).open).toBe(true)
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))

      // The server had made it all the same: the next press asks for the same
      // Notebase and the same notes, and finds them there.
      press("Save two")
      const again = pendingCreate(store)
      expect(again.notebaseId).toBe(pending.notebaseId)
      vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(exists())
      vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(madeSchema(pending))
      notebaseRowCreateManyMock.mockRejectedValueOnce(exists())
      notebaseRowCreateMock.mockRejectedValue(exists())
      createAndSave()
      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))
      expect(getStoredDictionaryConnection(store)?.notebaseId).toBe(pending.notebaseId)
      expect(notebaseRowCreateMock.mock.calls.map(([input]) => input.data.id)).toEqual(ids)
    })

    /**
     * The dialog's waits, on a clock the test moves: `pass(ms)` lets that long
     * go by, and `slowly(answer)` is a request that takes 0.7 s to answer.
     * Every other timer stays real.
     */
    function ownTheWaits() {
      const startTimer = globalThis.setTimeout
      const stopTimer = globalThis.clearTimeout
      let now = 0
      const waits = new Map<unknown, { due: number; handler: () => void }>()
      const spies = [
        vi.spyOn(globalThis, "setTimeout").mockImplementation(((
          handler: () => void,
          delay?: number,
          ...rest: unknown[]
        ) => {
          if (delay !== 30_000) return startTimer(handler, delay, ...rest)
          const id = {}
          waits.set(id, { due: now + delay, handler })
          return id
        }) as typeof setTimeout),
        vi.spyOn(globalThis, "clearTimeout").mockImplementation((id?: unknown) => {
          if (!waits.delete(id)) stopTimer(id as never)
        }),
      ]
      onTestFinished(() => {
        for (const spy of spies) spy.mockRestore()
      })
      const pass = (ms: number) => {
        now += ms
        for (const [id, { due, handler }] of waits) {
          if (due > now) continue
          waits.delete(id)
          handler()
        }
      }
      const slowly =
        <Answer,>(answer: () => Answer) =>
        async () => {
          pass(700)
          return answer()
        }
      return { pass, slowly }
    }
    const refused = (): never => {
      throw exists()
    }
    const failedWithNoAnswer = {
      type: "error",
      title: i18n.t("action.saveToNotebaseFailed"),
      description: i18n.t("action.saveToNotebaseNoAnswer"),
    }

    // After an answer got lost, the next try asks for every note in turn
    // (createNotesOnce): fifty of them at 0.7 s each take longer than one wait.
    it("gives each request its own half minute, so a try that asks for many notes in turn can finish", async () => {
      const { slowly } = ownTheWaits()
      const manyIds = Array.from({ length: 50 }, () => crypto.randomUUID())
      const { store, press } = renderSaves({
        "Save fifty": {
          action: createDictionaryAction(),
          results: manyIds.map(() => ({})),
          rowIds: manyIds,
        },
      })
      press("Save fifty")
      const pending = pendingCreate(store)
      // The Notebase and all its notes are there, from the try whose answer got lost.
      vi.mocked(orpcClient.notebase.create).mockImplementationOnce(slowly(refused))
      vi.mocked(orpcClient.notebase.getSchema).mockImplementationOnce(
        slowly(() => madeSchema(pending)),
      )
      notebaseRowCreateManyMock.mockImplementationOnce(slowly(refused))
      notebaseRowCreateMock.mockImplementation(slowly(refused))

      createAndSave()

      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))
      expect(notebaseRowCreateMock.mock.calls.map(([input]) => input.data.id)).toEqual(manyIds)
      expect(getStoredDictionaryConnection(store)?.notebaseId).toBe(pending.notebaseId)
      expect(manyIds.every((id) => layoutQueries.isSaved(id))).toBe(true)
      expect(toastManagerMock.add).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "error" }),
      )
    })

    it("stops waiting half a minute after the last answer when a request of such a try never answers", async () => {
      const { pass, slowly } = ownTheWaits()
      const { store, press, pending } = openDialog()
      vi.mocked(orpcClient.notebase.create).mockImplementationOnce(slowly(refused))
      vi.mocked(orpcClient.notebase.getSchema).mockImplementationOnce(
        slowly(() => madeSchema(pending)),
      )
      notebaseRowCreateManyMock.mockImplementationOnce(slowly(refused))
      // The first note is there; nothing comes back for the second.
      notebaseRowCreateMock
        .mockImplementationOnce(slowly(refused))
        .mockReturnValueOnce(new Promise(() => {}))
      const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

      createAndSave()
      await waitFor(() => expect(notebaseRowCreateMock).toHaveBeenCalledTimes(2))
      await settle()

      // 2.8 s of answers, then silence: the wait is the last request's own.
      pass(29_999)
      await settle()
      expect(toastManagerMock.add).not.toHaveBeenCalled()
      pass(1)
      await waitFor(() => expect(toastManagerMock.add).toHaveBeenCalledWith(failedWithNoAnswer))

      expect(store.get(saveToNotebaseDialogAtom).open).toBe(true)
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))
      // What the server holds is found by the next press, which asks for the same Notebase.
      press("Save two")
      expect(pendingCreate(store).notebaseId).toBe(pending.notebaseId)
    })

    it("leaves a refusal that is not about its Notebase a failure", async () => {
      const { store, pending } = openDialog()
      vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(exists())
      vi.mocked(orpcClient.notebase.getSchema).mockRejectedValueOnce(
        new ORPCError("NOT_FOUND", { status: 404 }),
      )

      createAndSave()

      await waitFor(() =>
        expect(toastManagerMock.add).toHaveBeenCalledWith(
          expect.objectContaining({ type: "error", title: i18n.t("action.saveToNotebaseFailed") }),
        ),
      )
      expect(store.get(saveToNotebaseDialogAtom).open).toBe(true)
      expect(getStoredDictionaryConnection(store)).toBeUndefined()
      expect(layoutQueries.isSaved(ids[0])).toBe(false)
      expect(pending.rows).toHaveLength(2)
    })

    it("does not look for a Notebase the server said it would not make", async () => {
      openDialog()
      vi.mocked(orpcClient.notebase.create).mockRejectedValueOnce(
        new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 }),
      )

      createAndSave()

      await waitFor(() =>
        expect(toastManagerMock.add).toHaveBeenCalledWith(
          expect.objectContaining({ title: i18n.t("action.saveToNotebaseLimitExceeded") }),
        ),
      )
      expect(orpcClient.notebase.getSchema).not.toHaveBeenCalled()
    })

    it("stays open while the save is on its way", async () => {
      const { store } = openDialog()
      let finish!: (value: unknown) => void
      vi.mocked(orpcClient.notebase.create).mockReturnValueOnce(
        new Promise((resolve) => (finish = resolve)) as never,
      )
      createAndSave()
      await screen.findByRole("button", { name: i18n.t("action.saveToNotebaseSaving") })

      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
      expect(store.get(saveToNotebaseDialogAtom).open).toBe(true)

      finish({ txid: 1 })
      await waitFor(() => expect(store.get(saveToNotebaseDialogAtom).open).toBe(false))
    })
  })

  // One card's layout may save for two actions, each with its own link.
  it("reminds of the fields one action left undecided though another saved meanwhile", async () => {
    const termOnly = createConnectedDictionaryAction()
    termOnly.notebaseConnection!.mappings = termOnly.notebaseConnection!.mappings.slice(0, 1)
    const undecidedNames = termOnly.outputSchema.slice(1).map((field) => field.name)
    vi.mocked(orpcClient.notebase.getSchema).mockResolvedValueOnce(createSchemaForAction(termOnly))
    let finishFirst!: (value: unknown) => void
    notebaseRowCreateMock.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)))
    const { outcomes, press } = renderSaves({
      "Save the term": { action: termOnly, results: [{}] },
      "Save the summary": { action: createConnectedAction(), results: [{ summary: "Short" }] },
    })

    press("Save the term")
    await waitFor(() => expect(notebaseRowCreateMock).toHaveBeenCalledTimes(1))
    press("Save the summary")
    await waitFor(() => expect(outcomes).toEqual(["saved"]))
    expect(toastManagerMock.add).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "success", description: "Summarize Notes" }),
    )

    finishFirst({ txid: 1 })
    await waitFor(() => expect(outcomes).toEqual(["saved", "saved"]))
    expect(toastManagerMock.add).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "warning" }),
    )
    expect(vi.mocked(formatUiList)).toHaveBeenLastCalledWith(undecidedNames)
  })
})

describe("saveNoteButton with connected apps", () => {
  const ankiSettings = {
    enabled: true,
    deckName: "Read Frog",
    modelName: "Read Frog · Summarize",
    createdModelFields: ["summary"],
    mappings: [{ fieldId: "field-summary", ankiField: "summary" }],
    skippedFieldIds: [ANKI_ORIGIN_FIELD_ID],
  }

  // Stored too: the config atom reads storage again once mounted.
  async function configWithApps(ankiConnected: boolean) {
    const config = cloneConfig(DEFAULT_CONFIG)
    config.connectedApps.anki.connected = ankiConnected
    await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
    return config
  }

  async function openMenu() {
    const trigger = screen.getByRole("button", { name: i18n.t("connectedApps.menu.label") })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    return await screen.findByRole("menu")
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    await fakeBrowser.storage.local.clear()
    mockAuthState.session = null as unknown as typeof mockAuthState.session
    mockAuthState.isPending = false
  })

  it("saves to the action's default app without a Read Frog account", async () => {
    const action = { ...createAction(), saveDestination: "anki" as const, anki: ankiSettings }
    const config = await configWithApps(true)
    vi.mocked(sendMessage).mockImplementation((async (type: string) =>
      type === "saveToConnectedApp"
        ? { ok: true, saved: 1, duplicates: 0 }
        : undefined) as unknown as typeof sendMessage)

    renderButton(config, action)
    fireEvent.click(screen.getByRole("button", { name: i18n.t("connectedApps.saveTo.anki") }))

    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith("saveToConnectedApp", {
        payload: {
          app: "anki",
          deckName: "Read Frog",
          modelName: "Read Frog · Summarize",
          createModelFields: ["summary"],
          requiredFields: ["summary"],
          notes: [{ fields: { summary: "A short summary" } }],
        },
      }),
    )
    await waitFor(() =>
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({ type: "success", title: "connectedApps.toast.anki.saved" }),
      ),
    )
    expect(orpcClient.notebase.create).not.toHaveBeenCalled()
    expect(getNoteSaveCompletions()).toEqual([
      expect.objectContaining({ destination: "anki", outcome: "success", path: "direct" }),
    ])
  })

  it("saves this one result to an app from the menu, leaving the default as it is", async () => {
    const action = { ...createAction(), anki: ankiSettings }
    renderButton(await configWithApps(true), action)
    vi.mocked(sendMessage).mockResolvedValue({ ok: true, saved: 1, duplicates: 0 })

    expect(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }),
    ).toBeInTheDocument()
    await openMenu()
    fireEvent.click(screen.getByRole("menuitem", { name: /connectedApps\.names\.anki/ }))

    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith("saveToConnectedApp", {
        payload: expect.objectContaining({ app: "anki" }),
      }),
    )
    expect(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }),
    ).toBeInTheDocument()
  })

  it("tells the panel when a retry from the toast saves after all", async () => {
    const action = { ...createAction(), saveDestination: "anki" as const, anki: ankiSettings }
    const answers = [
      { ok: false, error: { kind: "unavailable", reason: "not_running" } },
      { ok: true, saved: 1, duplicates: 0 },
    ]
    vi.mocked(sendMessage).mockImplementation((async (type: string) =>
      type === "saveToConnectedApp" ? answers.shift() : undefined) as unknown as typeof sendMessage)
    const onSave = vi.fn<(outcome: string) => void>()

    renderButton(await configWithApps(true), action, { onSave })
    fireEvent.click(screen.getByRole("button", { name: i18n.t("connectedApps.saveTo.anki") }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("failed"))
    const failure = toastManagerMock.add.mock.calls.find(
      ([toast]) => toast.title === "connectedApps.toast.anki.unavailable",
    )?.[0] as { actionProps: { onClick: () => void } }
    failure.actionProps.onClick()

    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith("saved"))
    expect(toastManagerMock.close).toHaveBeenCalled()
    expect(answers).toHaveLength(0)
  })

  // The toast's button runs the save the click made, seconds later: the
  // Notebase save's refreshed connection goes onto the settings as they are then.
  it("keeps a setting changed while a failed save's toast was up, when it saves to the Notebase instead", async () => {
    mockAuthState.session = {
      user: { id: "user-1", name: "Reader", email: "reader@example.com", image: null },
    }
    vi.mocked(orpcClient.notebase.list).mockResolvedValue([
      { id: "notebase-1", name: "Summarize Notes", srsSleepingAt: null },
    ])
    vi.mocked(orpcClient.notebase.getSchema).mockResolvedValue(createSchema())
    notebaseRowCreateMock.mockResolvedValue({ txid: 1 })
    vi.mocked(sendMessage).mockImplementation((async (type: string) =>
      type === "saveToConnectedApp"
        ? { ok: false, error: { kind: "unavailable", reason: "not_running" } }
        : undefined) as unknown as typeof sendMessage)
    const action = {
      ...createConnectedAction(),
      saveDestination: "anki" as const,
      anki: ankiSettings,
    }
    const config = await configWithApps(true)
    config.selectionToolbar.customActions = [action]
    await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })

    const { store } = renderButton(config, action)
    fireEvent.click(screen.getByRole("button", { name: i18n.t("connectedApps.saveTo.anki") }))
    const failure = await waitFor(() => {
      const toast = toastManagerMock.add.mock.calls.find(
        ([added]) => added.title === "connectedApps.toast.anki.unavailable",
      )?.[0] as { data: { secondaryActions: Array<{ children: string; onClick: () => void }> } }
      expect(toast).toBeDefined()
      return toast
    })
    await act(async () => {
      await store.set(configFieldsAtomMap.selectionToolbar, {
        ...store.get(configFieldsAtomMap.selectionToolbar),
        opacity: 42,
      })
    })

    failure.data.secondaryActions
      .find((button) => button.children === "connectedApps.toast.saveToNotebaseInstead")!
      .onClick()

    await waitFor(() => expect(notebaseRowCreateMock).toHaveBeenCalled())
    expect(store.get(configFieldsAtomMap.selectionToolbar).opacity).toBe(42)
  })

  it("names the fields a save to Anki left out, and leaves them out for good when asked", async () => {
    const action = {
      ...createAction(),
      outputSchema: [
        ...createAction().outputSchema,
        { id: "field-tips", name: "tips", type: "string" as const, description: "" },
      ],
      saveDestination: "anki" as const,
      anki: ankiSettings,
    }
    const config = await configWithApps(true)
    config.selectionToolbar.customActions = [action]
    await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
    vi.mocked(sendMessage).mockImplementation((async (type: string) =>
      type === "saveToConnectedApp"
        ? { ok: true, saved: 1, duplicates: 0 }
        : undefined) as unknown as typeof sendMessage)

    const { store } = renderButton(config, action)
    fireEvent.click(screen.getByRole("button", { name: i18n.t("connectedApps.saveTo.anki") }))

    await waitFor(() =>
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "warning",
          title: "connectedApps.toast.anki.savedUndecided",
          description: formatUiList(["tips"]),
        }),
      ),
    )
    const warning = toastManagerMock.add.mock.calls.at(-1)![0] as {
      actionProps: { children: string; onClick: () => void }
      data: { secondaryActions: Array<{ children: string; onClick: () => void }> }
    }
    expect(warning.actionProps.children).toBe("connectedApps.toast.skipUndecided")
    expect(warning.data.secondaryActions.map((button) => button.children)).toEqual([
      "connectedApps.toast.goConfigure",
    ])

    warning.data.secondaryActions[0]!.onClick()
    expect(sendMessage).toHaveBeenCalledWith("openOptionsPage", {
      route: buildCustomActionOptionsRoute(action.id, { tab: "save", card: "anki" }),
    })

    warning.actionProps.onClick()
    await waitFor(() =>
      expect(
        store.get(configFieldsAtomMap.selectionToolbar).customActions[0]?.anki?.skippedFieldIds,
      ).toEqual([ANKI_ORIGIN_FIELD_ID, "field-tips"]),
    )
  })

  it("says what to map when nothing goes into Anki's first field, and links to the mapping", async () => {
    const action = { ...createAction(), saveDestination: "anki" as const, anki: ankiSettings }
    vi.mocked(sendMessage).mockImplementation((async (type: string) =>
      type === "saveToConnectedApp"
        ? {
            ok: false,
            error: {
              kind: "needs_setup",
              reason: "first_field_unmapped",
              modelName: "Basic",
              fieldName: "Front",
            },
          }
        : undefined) as unknown as typeof sendMessage)

    // The test i18n drops substitutions: the field name is read off the call.
    const translate = vi.spyOn(i18n, "t")
    renderButton(await configWithApps(true), action)
    fireEvent.click(screen.getByRole("button", { name: i18n.t("connectedApps.saveTo.anki") }))

    await waitFor(() =>
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: "connectedApps.toast.anki.firstFieldUnmapped",
          actionProps: expect.objectContaining({ children: "connectedApps.toast.goSettings" }),
        }),
      ),
    )
    const failure = toastManagerMock.add.mock.calls.at(-1)![0] as {
      description: string
      actionProps: { onClick: () => void }
    }
    expect(failure.description).toBe("connectedApps.toast.anki.firstFieldUnmappedDescription")
    expect(translate).toHaveBeenCalledWith(
      "connectedApps.toast.anki.firstFieldUnmappedDescription",
      ["Front"],
    )
    failure.actionProps.onClick()
    expect(sendMessage).toHaveBeenCalledWith("openOptionsPage", {
      route: buildCustomActionOptionsRoute(action.id, { tab: "save", card: "anki" }),
    })
    expect(getNoteSaveCompletions()).toEqual([
      expect.objectContaining({ destination: "anki", outcome: "failure" }),
    ])
  })

  it("says a stopped Anki is not running, and offers to retry, check its address, or save to the Notebase", async () => {
    const action = { ...createAction(), saveDestination: "anki" as const, anki: ankiSettings }
    vi.mocked(sendMessage).mockResolvedValue({
      ok: false,
      error: { kind: "unavailable", reason: "not_running" },
    })

    renderButton(await configWithApps(true), action)
    fireEvent.click(screen.getByRole("button", { name: i18n.t("connectedApps.saveTo.anki") }))

    await waitFor(() =>
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: "connectedApps.toast.anki.unavailable",
          actionProps: expect.objectContaining({ children: "connectedApps.toast.retry" }),
          data: {
            secondaryActions: [
              expect.objectContaining({ children: "connectedApps.toast.goSettings" }),
              expect.objectContaining({ children: "connectedApps.toast.saveToNotebaseInstead" }),
            ],
          },
        }),
      ),
    )
    expect(getNoteSaveCompletions()).toEqual([
      expect.objectContaining({ destination: "anki", outcome: "failure" }),
    ])

    // Anki may be at another address: the settings of the connection, not the action's.
    const failure = toastManagerMock.add.mock.calls.at(-1)![0] as {
      data: { secondaryActions: Array<{ onClick: () => void }> }
    }
    failure.data.secondaryActions[0]!.onClick()
    expect(sendMessage).toHaveBeenCalledWith("openOptionsPage", {
      route: buildConnectedAppRoute("anki"),
    })
  })

  // What AnkiConnect answers, said in the reader's language, with the buttons that can help.
  it.each([
    {
      error: { kind: "unavailable", reason: "busy", message: "A collection operation is active." },
      title: "connectedApps.toast.anki.busy",
      description: "connectedApps.toast.anki.busyDescription",
      descriptionArgs: ["connectedApps.toast.anki.busyDescription"],
      buttons: ["connectedApps.toast.retry", "connectedApps.toast.saveToNotebaseInstead"],
    },
    {
      error: { kind: "unavailable", reason: "timeout" },
      title: "connectedApps.toast.anki.busy",
      description: "connectedApps.toast.anki.busyDescription",
      descriptionArgs: ["connectedApps.toast.anki.busyDescription"],
      buttons: ["connectedApps.toast.retry", "connectedApps.toast.saveToNotebaseInstead"],
    },
    {
      error: { kind: "unavailable", reason: "collection_unavailable" },
      title: "connectedApps.toast.anki.notReady",
      description: "connectedApps.toast.anki.notReadyDescription",
      descriptionArgs: ["connectedApps.toast.anki.notReadyDescription"],
      buttons: ["connectedApps.toast.retry", "connectedApps.toast.saveToNotebaseInstead"],
    },
    {
      error: { kind: "needs_setup", reason: "addon_outdated" },
      title: "connectedApps.toast.anki.needsSetup",
      description: "connectedApps.toast.anki.addonOutdatedDescription",
      descriptionArgs: ["connectedApps.toast.anki.addonOutdatedDescription"],
      buttons: ["connectedApps.toast.goSettings", "connectedApps.toast.saveToNotebaseInstead"],
    },
    {
      error: { kind: "rejected", reason: "unknown", message: "Model name already exists" },
      title: "connectedApps.toast.anki.rejected",
      description: "connectedApps.toast.anki.rejectedMessage",
      // AnkiConnect's own words come after a sentence in the reader's language.
      descriptionArgs: ["connectedApps.toast.anki.rejectedMessage", ["Model name already exists"]],
      buttons: ["connectedApps.toast.saveToNotebaseInstead"],
    },
  ])("says what $error.reason means for the save", async (expected) => {
    const { error, title, description, descriptionArgs, buttons } = expected
    const action = { ...createAction(), saveDestination: "anki" as const, anki: ankiSettings }
    vi.mocked(sendMessage).mockResolvedValue({ ok: false, error } as never)
    const translate = vi.spyOn(i18n, "t")

    renderButton(await configWithApps(true), action)
    fireEvent.click(screen.getByRole("button", { name: i18n.t("connectedApps.saveTo.anki") }))

    await waitFor(() =>
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({ type: "error", title, description }),
      ),
    )
    const toast = toastManagerMock.add.mock.calls.at(-1)![0] as {
      actionProps: { children: string }
      data?: { secondaryActions: Array<{ children: string }> }
    }
    expect([
      toast.actionProps.children,
      ...(toast.data?.secondaryActions ?? []).map((button) => button.children),
    ]).toEqual(buttons)
    expect(translate).toHaveBeenCalledWith(...descriptionArgs)
  })
})

describe("saveNoteButton with Maimemo, connected for the reader's account", () => {
  const maimemoSettings = {
    enabled: true,
    notepadId: "np1",
    notepadTitle: "Read Frog",
    wordFieldId: "field-summary",
  }
  const connectedStatus: MaimemoStatus = {
    connected: true,
    connectedAt: new Date("2026-12-15T08:00:00Z"),
    scopes: ["openid", "offline_access", "open.memo.content"],
  }

  async function storedConfig() {
    const config = cloneConfig(DEFAULT_CONFIG)
    await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
    return config
  }

  async function openMenu() {
    const trigger = screen.getByRole("button", { name: i18n.t("connectedApps.menu.label") })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    return await screen.findByRole("menu")
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    await fakeBrowser.storage.local.clear()
    mockAuthState.session = {
      user: { id: "user-1", name: "Reader", email: "reader@example.com", image: null },
    }
    mockAuthState.isPending = false
    maimemoStatusMock.mockResolvedValue(NOT_CONNECTED)
  })

  it("asks the account only once the action uses Maimemo or the menu shows it", async () => {
    renderButton(await storedConfig(), createAction())
    await act(async () => {})
    expect(maimemoStatusMock).not.toHaveBeenCalled()

    await openMenu()

    await waitFor(() => expect(maimemoStatusMock).toHaveBeenCalledOnce())
  })

  it("saves to Maimemo when the account says it is connected", async () => {
    maimemoStatusMock.mockResolvedValue(connectedStatus)
    vi.mocked(sendMessage).mockResolvedValue({ ok: true, saved: 1, duplicates: 0 })
    const action = {
      ...createAction(),
      saveDestination: "maimemo" as const,
      maimemo: maimemoSettings,
    }
    renderButton(await storedConfig(), action)

    await waitFor(() => expect(maimemoStatusMock).toHaveBeenCalled())
    fireEvent.click(screen.getByRole("button", { name: i18n.t("connectedApps.saveTo.maimemo") }))

    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith("saveToConnectedApp", {
        payload: { app: "maimemo", notepadId: "np1", words: ["A short summary"] },
      }),
    )
  })

  it("keeps the title a renamed notepad has now for every action that saves to it", async () => {
    maimemoStatusMock.mockResolvedValue(connectedStatus)
    vi.mocked(sendMessage).mockImplementation((async (type: string) =>
      type === "saveToConnectedApp"
        ? { ok: true, saved: 1, duplicates: 0, notepadTitle: "英语生词" }
        : undefined) as unknown as typeof sendMessage)
    const action = {
      ...createAction(),
      saveDestination: "maimemo" as const,
      maimemo: maimemoSettings,
    }
    const config = await storedConfig()
    config.selectionToolbar.customActions = [
      action,
      { ...createAction(), id: "action-2", maimemo: maimemoSettings },
      {
        ...createAction(),
        id: "action-3",
        maimemo: { ...maimemoSettings, notepadId: "np2", notepadTitle: "考研词汇" },
      },
    ]
    await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
    const { store } = renderButton(config, action)

    await waitFor(() => expect(maimemoStatusMock).toHaveBeenCalled())
    fireEvent.click(screen.getByRole("button", { name: i18n.t("connectedApps.saveTo.maimemo") }))

    await waitFor(() =>
      expect(
        store
          .get(configFieldsAtomMap.selectionToolbar)
          .customActions.map((each) => each.maimemo?.notepadTitle),
      ).toEqual(["英语生词", "英语生词", "考研词汇"]),
    )
  })

  it("says Maimemo refused the save, in its own words, when it forbids it", async () => {
    maimemoStatusMock.mockResolvedValue(connectedStatus)
    const message =
      "common_permission_denied: Permission denied: request origin not match to application homepage_url"
    vi.mocked(sendMessage).mockResolvedValue({
      ok: false,
      error: {
        kind: "rejected",
        reason: "permission_denied",
        status: 403,
        code: "common_permission_denied",
        message,
      },
    })
    const action = {
      ...createAction(),
      saveDestination: "maimemo" as const,
      maimemo: maimemoSettings,
    }
    renderButton(await storedConfig(), action)

    await waitFor(() => expect(maimemoStatusMock).toHaveBeenCalled())
    fireEvent.click(screen.getByRole("button", { name: i18n.t("connectedApps.saveTo.maimemo") }))

    await waitFor(() =>
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: "connectedApps.toast.maimemo.forbidden",
          description: i18n.t("connectedApps.toast.maimemo.rejectedMessage", [message]),
        }),
      ),
    )
  })

  it("saves to the Notebase by default once the account says Maimemo is not connected", async () => {
    const action = {
      ...createAction(),
      saveDestination: "maimemo" as const,
      maimemo: maimemoSettings,
    }
    renderButton(await storedConfig(), action)

    expect(
      await screen.findByRole("button", { name: i18n.t("action.saveToNotebase") }),
    ).toBeInTheDocument()
  })

  it("counts a connection without the scope saving needs as not connected", async () => {
    maimemoStatusMock.mockResolvedValue({ ...connectedStatus, scopes: ["openid"] })
    const action = {
      ...createAction(),
      saveDestination: "maimemo" as const,
      maimemo: maimemoSettings,
    }
    renderButton(await storedConfig(), action)

    expect(
      await screen.findByRole("button", { name: i18n.t("action.saveToNotebase") }),
    ).toBeInTheDocument()
  })
})
