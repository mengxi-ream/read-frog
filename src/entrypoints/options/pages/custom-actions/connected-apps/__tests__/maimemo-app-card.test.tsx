// @vitest-environment jsdom
import type { ConnectedAppLink } from "../../atoms"
import type { Config } from "@/types/config/config"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { env } from "@/env"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  BUILT_IN_DICTIONARY_ACTION_ID,
  BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
} from "@/utils/constants/custom-action"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { getConnectedAppCardId, openInNewTab } from "@/utils/navigation"
import { connectedAppLinkAtom, justEnabledAppAtom } from "../../atoms"
import { ConnectedAppsConfig } from "../connected-apps-config"

interface MaimemoStatus {
  connected: boolean
  connectedAt: Date | null
  scopes: string[]
}

const mocks = vi.hoisted(() => ({
  session: null as null | { user: { id: string } },
  status: vi.fn<() => Promise<MaimemoStatus>>(),
  toastAdd: vi.fn<(toast: { title?: string }) => string>(),
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: { useSession: () => ({ data: mocks.session, isPending: false }) },
}))

vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    maimemoConnection: {
      status: {
        queryOptions: (options: object) => ({ ...options, queryFn: () => mocks.status() }),
        queryKey: () => ["maimemoConnection", "status"],
        key: () => ["maimemoConnection"],
      },
    },
  },
}))

vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => any>() }))

vi.mock("@/utils/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/navigation")>()),
  openInNewTab: vi.fn<(url: string) => Promise<void>>(),
}))

vi.mock("@/components/ui/base-ui/toast", () => ({ toastManager: { add: mocks.toastAdd } }))

const NOT_CONNECTED: MaimemoStatus = { connected: false, connectedAt: null, scopes: [] }
const CONNECTED: MaimemoStatus = {
  connected: true,
  connectedAt: new Date("2026-12-15T08:00:00Z"),
  scopes: ["openid", "offline_access", "open.memo.content"],
}
const t = (key: string) => i18n.t(`connectedApps.settings.${key}` as never)
const menuLabel = `${i18n.t("action.moreActions")}: ${i18n.t("connectedApps.names.maimemo")}`

async function renderSection(
  config: Config = structuredClone(DEFAULT_CONFIG),
  link?: ConnectedAppLink,
) {
  // Stored too: the config atom reads storage again once mounted.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  if (link) store.set(connectedAppLinkAtom, link)
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Provider store={store}>
        <ConnectedAppsConfig />
      </Provider>
    </QueryClientProvider>,
  )
  const card = document.getElementById(getConnectedAppCardId("maimemo"))!
  return { store, card }
}

/** Opens the connected card's menu and picks Disconnect. */
async function chooseDisconnect(card: HTMLElement) {
  const trigger = await within(card).findByRole("button", { name: menuLabel })
  fireEvent.pointerDown(trigger)
  fireEvent.click(trigger)
  fireEvent.click(await screen.findByRole("menuitem", { name: t("disconnect") }))
}

function dictionaryOf(store: ReturnType<typeof createStore>) {
  return store.get(configFieldsAtomMap.selectionToolbar).builtInActions.dictionary
}

describe("the Maimemo card", () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await fakeBrowser.storage.local.clear()
    mocks.session = { user: { id: "user-1" } }
    mocks.status.mockResolvedValue(NOT_CONNECTED)
  })

  it("connects on the website, in a new tab", async () => {
    const { card } = await renderSection()

    const connect = await within(card).findByRole("button", { name: t("connect") })
    expect(card).toHaveTextContent(t("maimemo.connectHelp"))
    fireEvent.click(connect)

    expect(openInNewTab).toHaveBeenCalledWith(
      new URL("/oauth/maimemo/start", env.WXT_WEBSITE_URL).toString(),
    )
    expect(within(card).queryByRole("textbox")).toBeNull()
  })

  it("says connecting needs a Read Frog login, without asking the account", async () => {
    mocks.session = null
    const { card } = await renderSection()

    expect(await within(card).findByRole("button", { name: t("connect") })).toBeVisible()
    expect(card).toHaveTextContent(t("maimemo.needsAccount"))
    expect(mocks.status).not.toHaveBeenCalled()
  })

  it("counts a connection without the scope saving needs as not connected", async () => {
    mocks.status.mockResolvedValue({ ...CONNECTED, scopes: ["openid"] })
    const { card } = await renderSection()

    expect(await within(card).findByRole("button", { name: t("connect") })).toBeVisible()
    expect(mocks.status).toHaveBeenCalled()
  })

  it("reads the account again on focus, and then turns Maimemo on for the action the link came from", async () => {
    // The reader's Maimemo has no notepad yet: one is made for the action.
    vi.mocked(sendMessage).mockImplementation((async (type: string) =>
      type === "listMaimemoNotepads"
        ? { ok: true, notepads: [] }
        : type === "createMaimemoNotepad"
          ? { ok: true, notepad: { id: "np-new", title: "Read Frog", createdAt: null } }
          : undefined) as never)
    const { store, card } = await renderSection(structuredClone(DEFAULT_CONFIG), {
      app: "maimemo",
      intent: "connect",
      actionId: BUILT_IN_DICTIONARY_ACTION_ID,
    })
    await within(card).findByRole("button", { name: t("connect") })
    expect(dictionaryOf(store).maimemo?.enabled).not.toBe(true)

    // Back from Maimemo's page, connected.
    mocks.status.mockResolvedValue(CONNECTED)
    await act(async () => {
      window.dispatchEvent(new Event("focus"))
    })

    await waitFor(() =>
      expect(dictionaryOf(store).maimemo).toMatchObject({ enabled: true, notepadId: "np-new" }),
    )
    expect(card).toHaveTextContent(t("connected"))
    expect(store.get(justEnabledAppAtom)).toEqual({
      app: "maimemo",
      actionId: BUILT_IN_DICTIONARY_ACTION_ID,
    })
    expect(store.get(connectedAppLinkAtom)).toBeNull()
  })

  // A link from an action's "Save to" tab opens no new page: the card is the
  // one that took the first link.
  it("turns Maimemo on for a second link on the same page too", async () => {
    vi.mocked(sendMessage).mockImplementation((async (type: string) =>
      type === "listMaimemoNotepads"
        ? { ok: true, notepads: [{ id: "np-1", title: "Read Frog", createdAt: null }] }
        : undefined) as never)
    mocks.status.mockResolvedValue(CONNECTED)
    const config = structuredClone(DEFAULT_CONFIG)
    const wordField = findSelectionToolbarAction(
      config.selectionToolbar,
      BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
    )!.outputSchema[0]!
    config.selectionToolbar.builtInActions.sentenceAnalysis.maimemo = {
      enabled: false,
      notepadId: "np-1",
      notepadTitle: "Read Frog",
      wordFieldId: wordField.id,
    }
    const { store } = await renderSection(config, {
      app: "maimemo",
      intent: "connect",
      actionId: BUILT_IN_DICTIONARY_ACTION_ID,
    })
    await waitFor(() => expect(dictionaryOf(store).maimemo?.enabled).toBe(true))

    act(() => {
      store.set(connectedAppLinkAtom, {
        app: "maimemo",
        intent: "connect",
        actionId: BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
      })
    })

    await waitFor(() =>
      expect(
        store.get(configFieldsAtomMap.selectionToolbar).builtInActions.sentenceAnalysis.maimemo
          ?.enabled,
      ).toBe(true),
    )
    expect(store.get(connectedAppLinkAtom)).toBeNull()
  })

  it("reads the account again when the page comes back into view", async () => {
    const { card } = await renderSection()
    await within(card).findByRole("button", { name: t("connect") })

    mocks.status.mockResolvedValue(CONNECTED)
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }))
    })

    await waitFor(() => expect(card).toHaveTextContent(t("connected")))
  })

  it("disconnects for the account, then sends the actions that saved to Maimemo back to the Notebase", async () => {
    mocks.status.mockResolvedValue(CONNECTED)
    vi.mocked(sendMessage).mockResolvedValue({ ok: true })
    const config = structuredClone(DEFAULT_CONFIG)
    const maimemo = { enabled: true, notepadTitle: "Read Frog" }
    config.selectionToolbar.builtInActions.dictionary.saveDestination = "maimemo"
    config.selectionToolbar.builtInActions.dictionary.maimemo = maimemo
    const { store, card } = await renderSection(config)

    await chooseDisconnect(card)
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent(t("maimemo.disconnectEverywhere"))
    fireEvent.click(within(dialog).getByRole("button", { name: t("disconnect") }))

    await waitFor(() => expect(dictionaryOf(store).saveDestination).toBe("notebase"))
    expect(sendMessage).toHaveBeenCalledWith("disconnectMaimemo")
    // Its settings stay, to work again on reconnecting.
    expect(dictionaryOf(store).maimemo).toEqual(maimemo)
    expect(await within(card).findByRole("button", { name: t("connect") })).toBeVisible()
  })

  it("leaves everything as it was when the account can't disconnect", async () => {
    mocks.status.mockResolvedValue(CONNECTED)
    vi.mocked(sendMessage).mockResolvedValue({
      ok: false,
      error: { kind: "unavailable", reason: "unknown" },
    })
    const config = structuredClone(DEFAULT_CONFIG)
    config.selectionToolbar.builtInActions.dictionary.saveDestination = "maimemo"
    config.selectionToolbar.builtInActions.dictionary.maimemo = {
      enabled: true,
      notepadTitle: "Read Frog",
    }
    const { store, card } = await renderSection(config)

    await chooseDisconnect(card)
    const dialog = await screen.findByRole("alertdialog")
    fireEvent.click(within(dialog).getByRole("button", { name: t("disconnect") }))

    await waitFor(() =>
      expect(mocks.toastAdd).toHaveBeenCalledWith(
        expect.objectContaining({ title: t("maimemo.disconnectFailed") }),
      ),
    )
    expect(dictionaryOf(store).saveDestination).toBe("maimemo")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(within(card).getByRole("button", { name: menuLabel })).toBeVisible()
  })
})

describe("connecting Maimemo", () => {
  const readFrogs = i18n.t("name")
  /** A Maimemo with `notepads`, whose making of one answers `made` (counted), or fails with `refusal`. */
  function answerMaimemo({
    notepads = [] as { id: string; title: string }[],
    refusal,
    listFails = false,
  }: {
    notepads?: { id: string; title: string }[]
    refusal?: string
    listFails?: boolean
  } = {}) {
    const made: string[] = []
    vi.mocked(sendMessage).mockImplementation((async (type: string, data: any) => {
      if (type === "listMaimemoNotepads") {
        return listFails
          ? { ok: false, error: { kind: "unavailable", reason: "http_error" } }
          : { ok: true, notepads: notepads.map((notepad) => ({ ...notepad, createdAt: null })) }
      }
      if (type === "createMaimemoNotepad") {
        made.push(data.notepad.title)
        return refusal
          ? { ok: false, error: { kind: "rejected", reason: refusal } }
          : {
              ok: true,
              notepad: { id: `np-new-${made.length}`, title: data.notepad.title, createdAt: null },
            }
      }
      return undefined
    }) as never)
    return made
  }

  function withMaimemo(maimemo: Record<string, { notepadId?: string } | undefined>) {
    const config = structuredClone(DEFAULT_CONFIG)
    for (const [key, settings] of Object.entries(maimemo)) {
      const action = config.selectionToolbar.builtInActions[key as "dictionary"]
      if (settings) action.maimemo = { enabled: true, notepadTitle: "Read Frog", ...settings }
    }
    return config
  }

  const builtIn = (store: ReturnType<typeof createStore>, key: "dictionary" | "sentenceAnalysis") =>
    store.get(configFieldsAtomMap.selectionToolbar).builtInActions[key].maimemo

  /** Renders the section not connected, then comes back to it connected. */
  async function connect(config: Config, link?: ConnectedAppLink) {
    const rendered = await renderSection(config, link)
    await within(rendered.card).findByRole("button", { name: t("connect") })
    mocks.status.mockResolvedValue(CONNECTED)
    await act(async () => {
      window.dispatchEvent(new Event("focus"))
    })
    await waitFor(() => expect(rendered.card).toHaveTextContent(t("connected")))
    return rendered
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    await fakeBrowser.storage.local.clear()
    mocks.session = { user: { id: "user-1" } }
    mocks.status.mockResolvedValue(NOT_CONNECTED)
  })

  it("makes Read Frog's notepad in an account with none, for an action that had Maimemo on without one", async () => {
    const made = answerMaimemo()
    const { store } = await connect(withMaimemo({ dictionary: {} }))

    await waitFor(() =>
      expect(builtIn(store, "dictionary")).toMatchObject({
        enabled: true,
        notepadId: "np-new-1",
        notepadTitle: readFrogs,
      }),
    )
    expect(made).toEqual([readFrogs])
  })

  it("makes Read Frog's notepad in an account with none, though no action has Maimemo on", async () => {
    const made = answerMaimemo()
    await connect(withMaimemo({}))

    await waitFor(() => expect(made).toEqual([readFrogs]))
  })

  it("keeps a notepad the account has, and gives an action whose notepad it lacks that one", async () => {
    const made = answerMaimemo({ notepads: [{ id: "np-kept", title: "考研词汇" }] })
    const { store } = await connect(
      withMaimemo({
        dictionary: { notepadId: "np-gone" },
        sentenceAnalysis: { notepadId: "np-kept" },
      }),
    )

    await waitFor(() => expect(builtIn(store, "dictionary")?.notepadId).toBe("np-kept"))
    expect(builtIn(store, "dictionary")?.notepadTitle).toBe("考研词汇")
    expect(builtIn(store, "sentenceAnalysis")).toMatchObject({ notepadId: "np-kept" })
    expect(made).toEqual([])
  })

  it("changes no action when Maimemo makes no more notepads, and says so", async () => {
    const made = answerMaimemo({ refusal: "notepad_limit" })
    const { store } = await connect(withMaimemo({ dictionary: {} }))

    await waitFor(() =>
      expect(mocks.toastAdd).toHaveBeenCalledWith(
        expect.objectContaining({ title: i18n.t("connectedApps.maimemoNotepadLimit") }),
      ),
    )
    expect(made).toEqual([readFrogs])
    expect(builtIn(store, "dictionary")).toEqual({ enabled: true, notepadTitle: "Read Frog" })
  })

  it("changes nothing when the notepads can't be read", async () => {
    const made = answerMaimemo({ listFails: true })
    const { store } = await connect(withMaimemo({ dictionary: { notepadId: "np-old" } }))

    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith("listMaimemoNotepads"))
    await act(async () => {})
    expect(made).toEqual([])
    expect(builtIn(store, "dictionary")?.notepadId).toBe("np-old")
  })

  it("makes one notepad when a link turns Maimemo on for one action as another is set up", async () => {
    const made = answerMaimemo()
    const { store } = await connect(withMaimemo({ sentenceAnalysis: {} }), {
      app: "maimemo",
      intent: "connect",
      actionId: BUILT_IN_DICTIONARY_ACTION_ID,
    })

    await waitFor(() => expect(builtIn(store, "sentenceAnalysis")?.notepadId).toBe("np-new-1"))
    await waitFor(() => expect(builtIn(store, "dictionary")?.notepadId).toBe("np-new-1"))
    expect(made).toEqual([readFrogs])
  })

  it("makes nothing on a page opened with Maimemo already connected", async () => {
    mocks.status.mockResolvedValue(CONNECTED)
    const made = answerMaimemo()
    const { card } = await renderSection(withMaimemo({ dictionary: {} }))

    await waitFor(() => expect(card).toHaveTextContent(t("connected")))
    await act(async () => {
      window.dispatchEvent(new Event("focus"))
    })
    expect(sendMessage).not.toHaveBeenCalledWith("listMaimemoNotepads")
    expect(made).toEqual([])
  })
})
