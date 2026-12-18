// @vitest-environment jsdom
import type { NotebaseGetSchemaOutput } from "@read-frog/api-contract"
import type { NoteOriginInput } from "@read-frog/definitions"
import type { SurfaceByFeature } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type {
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionNotebaseConnection,
} from "@/types/config/selection-toolbar"
import { ORPCError } from "@orpc/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { env } from "@/env"
import { ANKI_ORIGIN_FIELD_ID } from "@/types/config/connected-apps"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { formatUiList, i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { buildConnectedAppRoute, buildCustomActionOptionsRoute } from "@/utils/navigation"
import { mapNotebaseField } from "@/utils/notebase/mapping"
import { orpcClient } from "@/utils/orpc/client"
import { SaveNoteButton } from "../save-note-button"
import { saveToNotebaseDialogAtom } from "../save-to-notebase-dialog-atom"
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

vi.mock("@/utils/orpc/client", () => ({
  orpc: {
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

  it("renders when beta experience is disabled", () => {
    const config = cloneConfig(DEFAULT_CONFIG)

    renderButton(config, createAction())

    expect(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") })).toBeEnabled()
  })

  it("opens a create/connect dialog for an unconnected custom action", () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    renderButton(config, createAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    expect(screen.getByText(i18n.t("action.saveToNotebaseCreateTitle"))).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseCreateAndSaveShort") }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseConnectExisting") }),
    ).toBeInTheDocument()
  })

  it("opens the created notebase after creating and saving", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    renderButton(config, createAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))
    fireEvent.click(
      screen.getByRole("button", { name: i18n.t("action.saveToNotebaseCreateAndSaveShort") }),
    )

    await waitFor(() => {
      expect(orpcClient.notebase.create).toHaveBeenCalledTimes(1)
    })

    const createInput = vi.mocked(orpcClient.notebase.create).mock.calls[0]?.[0] as
      | { id: string }
      | undefined
    expect(createInput?.id).toBeTruthy()

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith("openPage", {
        url: expect.stringContaining(`/notebase/${encodeURIComponent(createInput!.id)}`),
        active: true,
      })
    })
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

  it("shows the saved notebase name in the success toast and opens its URL from the toast action", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    renderButton(config, createConnectedAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    await waitFor(() => {
      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "success",
          title: i18n.t("action.saveToNotebaseSuccess"),
          description: "Summarize Notes",
          actionProps: expect.objectContaining({
            children: i18n.t("action.openNotebase"),
            onClick: expect.any(Function),
          }),
        }),
      )
    })

    const toastOptions = toastManagerMock.add.mock.calls[0]?.[0] as
      | { actionProps?: { onClick?: () => void }; description?: string }
      | undefined
    toastOptions?.actionProps?.onClick?.()

    expect(toastManagerMock.close).toHaveBeenCalledWith("toast-id")
    expect(sendMessage).toHaveBeenCalledWith("openPage", {
      url: expect.stringContaining("/notebase/notebase-1"),
      active: true,
    })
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

  it("does not mark guide complete for non-Dictionary custom actions", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    guideTrackingMocks.canUseGuideDictionaryNotebaseTracking.mockReturnValue(false)
    renderButton(config, createConnectedAction())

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
      data?: { secondaryActions?: Array<{ onClick: () => void }> }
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

    it("names them with a choice to skip them or configure", async () => {
      const action = createTermOnlyDictionaryAction()
      const undecided = action.outputSchema.slice(1)

      await saveAndGetWarning(action)

      expect(toastManagerMock.add).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "warning",
          title: i18n.t("action.saveToNotebaseUndecidedTitle"),
          actionProps: expect.objectContaining({
            children: i18n.t("action.saveToNotebaseSkipUndecided"),
          }),
          data: {
            secondaryActions: [
              expect.objectContaining({ children: i18n.t("action.saveToNotebaseGoConfigure") }),
            ],
          },
        }),
      )
      expect(vi.mocked(formatUiList)).toHaveBeenLastCalledWith(undecided.map((field) => field.name))
    })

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

    it("opens the mappings from the toast", async () => {
      const action = createTermOnlyDictionaryAction()
      const { toast } = await saveAndGetWarning(action)

      toast.data?.secondaryActions?.[0]?.onClick()

      expect(sendMessage).toHaveBeenCalledWith("openOptionsPage", {
        route: buildCustomActionOptionsRoute(action.id, { tab: "save", card: "notebase" }),
      })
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

  it("closes the create/connect dialog when clicking outside", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    renderButton(config, createAction())

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.saveToNotebase") }))

    const overlay = document.querySelector("[data-slot='dialog-overlay']")
    expect(overlay).toBeInTheDocument()

    const mouseDownEvent = new MouseEvent("mousedown", { bubbles: true, button: 0 })
    Object.defineProperty(mouseDownEvent, "composedPath", {
      value: () => [overlay, document.body, document, window],
    })
    const clickEvent = new MouseEvent("click", { bubbles: true, button: 0 })
    Object.defineProperty(clickEvent, "composedPath", {
      value: () => [overlay, document.body, document, window],
    })

    act(() => {
      overlay!.dispatchEvent(mouseDownEvent)
      overlay!.dispatchEvent(clickEvent)
    })

    await waitFor(() => {
      expect(screen.queryByText(i18n.t("action.saveToNotebaseCreateTitle"))).not.toBeInTheDocument()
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

  it("offers the other destinations, each by what it needs", async () => {
    renderButton(await configWithApps(true), createAction())

    const menu = await openMenu()

    expect(menu).toHaveTextContent("connectedApps.menu.label")
    // Anki is connected but off for this action; Maimemo is not connected.
    const anki = screen.getByRole("menuitem", { name: /connectedApps\.names\.anki/ })
    expect(anki).toHaveTextContent("connectedApps.menu.goEnable")
    const maimemo = screen.getByRole("menuitem", { name: /connectedApps\.names\.maimemo/ })
    expect(maimemo).toHaveTextContent("connectedApps.menu.goConnect")
    expect(screen.queryByRole("menuitem", { name: /connectedApps\.names\.notebase/ })).toBeNull()

    fireEvent.click(maimemo)

    expect(sendMessage).toHaveBeenCalledWith("openOptionsPage", {
      route: buildConnectedAppRoute("maimemo", { intent: "connect", actionId: "action-1" }),
    })
  })

  it("links an app that is connected but off to turning it on for the action", async () => {
    renderButton(await configWithApps(true), createAction())

    await openMenu()
    fireEvent.click(screen.getByRole("menuitem", { name: /connectedApps\.names\.anki/ }))

    expect(sendMessage).toHaveBeenCalledWith("openOptionsPage", {
      route: buildConnectedAppRoute("anki", { intent: "enable", actionId: "action-1" }),
    })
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
  const maimemoSettings = { enabled: true, notepadTitle: "Read Frog", wordFieldId: "field-summary" }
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
        payload: {
          app: "maimemo",
          notepadTitle: "Read Frog",
          notepadBrief: "connectedApps.maimemoNotepadBrief",
          words: ["A short summary"],
        },
      }),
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

  it("links a connected Maimemo that is off for the action to turning it on", async () => {
    maimemoStatusMock.mockResolvedValue(connectedStatus)
    renderButton(await storedConfig(), createAction())

    await openMenu()
    const maimemo = screen.getByRole("menuitem", { name: /connectedApps\.names\.maimemo/ })
    await waitFor(() => expect(maimemo).toHaveTextContent("connectedApps.menu.goEnable"))
    fireEvent.click(maimemo)

    expect(sendMessage).toHaveBeenCalledWith("openOptionsPage", {
      route: buildConnectedAppRoute("maimemo", { intent: "enable", actionId: "action-1" }),
    })
  })
})
