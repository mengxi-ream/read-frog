// @vitest-environment jsdom
import type { ConnectedAppLink } from "../../atoms"
import type { Config } from "@/types/config/config"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { DEFAULT_ANKI_CONNECT_URL } from "@/types/config/connected-apps"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { getConnectedAppCardId } from "@/utils/navigation"
import { connectedAppLinkAtom } from "../../atoms"
import { ConnectedAppsConfig } from "../connected-apps-config"

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: { useSession: () => ({ data: null, isPending: false }) },
}))

vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    maimemoConnection: {
      status: {
        queryOptions: (options: object) => ({
          ...options,
          queryFn: async () => ({ connected: false, connectedAt: null, scopes: [] }),
        }),
        queryKey: () => ["maimemoConnection", "status"],
        key: () => ["maimemoConnection"],
      },
    },
  },
}))

vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => any>() }))

vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: vi.fn<(...args: any[]) => any>() },
}))

const t = (key: string) => i18n.t(`connectedApps.settings.${key}` as never)
const menuLabel = `${i18n.t("action.moreActions")}: ${i18n.t("connectedApps.names.anki")}`

type ProbeAnswer = { ok: true } | { ok: false; error: { kind: string; reason: string } }

/** Answers each probe with the next answer given; everything else Anki is asked fails. */
function answerProbes(...answers: ProbeAnswer[]) {
  vi.mocked(sendMessage).mockImplementation((async (type: string) =>
    type === "probeConnectedApp"
      ? (answers.shift() ?? { ok: true })
      : { ok: false, error: { kind: "unavailable", reason: "not_running" } }) as never)
}

const NOT_RUNNING: ProbeAnswer = {
  ok: false,
  error: { kind: "unavailable", reason: "not_running" },
}
const BAD_KEY: ProbeAnswer = { ok: false, error: { kind: "needs_setup", reason: "bad_key" } }

async function renderSection(configure?: (config: Config) => void, link?: ConnectedAppLink) {
  const config: Config = structuredClone(DEFAULT_CONFIG)
  configure?.(config)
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
  const card = document.getElementById(getConnectedAppCardId("anki"))!
  return { store, card }
}

function probes() {
  return vi
    .mocked(sendMessage)
    .mock.calls.filter(([type]) => type === "probeConnectedApp")
    .map(([, request]) => request)
}

describe("the Anki card", () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await fakeBrowser.storage.local.clear()
  })

  it("shows the steps when no Anki answers, and tries again from the same button", async () => {
    answerProbes(NOT_RUNNING)
    const { store, card } = await renderSection()

    expect(card).toHaveTextContent(t("anki.needs"))
    fireEvent.click(within(card).getByRole("button", { name: t("connect") }))

    expect(await within(card).findByText(t("anki.notFound"))).toBeVisible()
    expect(card).toHaveTextContent(t("anki.stepInstall"))
    const retry = within(card).getByRole("button", { name: t("anki.retry") })
    fireEvent.click(retry)

    await waitFor(() =>
      expect(store.get(configFieldsAtomMap.connectedApps).anki.connected).toBe(true),
    )
    expect(probes()).toEqual([
      { app: "anki", url: DEFAULT_ANKI_CONNECT_URL },
      { app: "anki", url: DEFAULT_ANKI_CONNECT_URL },
    ])
    expect(card).toHaveTextContent(t("connected"))
    expect(card).toHaveTextContent(t("anki.actionsTitle"))
  })

  it("keeps a changed address only once Anki answers at it", async () => {
    answerProbes(NOT_RUNNING, NOT_RUNNING, { ok: true })
    const { store, card } = await renderSection()
    fireEvent.click(within(card).getByRole("button", { name: t("connect") }))
    fireEvent.click(await within(card).findByRole("button", { name: t("anki.notDefaultAddress") }))

    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getByLabelText(t("anki.url")), {
      target: { value: "http://127.0.0.1:9999" },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: t("anki.saveAndReconnect") }))

    expect(await within(dialog).findByText(t("anki.notFound"))).toBeVisible()
    expect(store.get(configFieldsAtomMap.connectedApps).anki.url).toBe(DEFAULT_ANKI_CONNECT_URL)

    fireEvent.click(within(dialog).getByRole("button", { name: t("anki.saveAndReconnect") }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(store.get(configFieldsAtomMap.connectedApps).anki).toEqual({
      connected: true,
      url: "http://127.0.0.1:9999",
      secretKey: undefined,
    })
  })

  it("asks for the key in the card when AnkiConnect wants one", async () => {
    answerProbes(BAD_KEY, { ok: true })
    const { store, card } = await renderSection()
    fireEvent.click(within(card).getByRole("button", { name: t("connect") }))

    const key = await within(card).findByLabelText(t("anki.keyFromSettings"))
    expect(card).toHaveTextContent(t("anki.badKey"))
    fireEvent.change(key, { target: { value: " secret " } })
    fireEvent.click(within(card).getByRole("button", { name: t("connect") }))

    await waitFor(() =>
      expect(store.get(configFieldsAtomMap.connectedApps).anki).toEqual({
        connected: true,
        url: DEFAULT_ANKI_CONNECT_URL,
        secretKey: "secret",
      }),
    )
    expect(probes().at(-1)).toEqual({
      app: "anki",
      url: DEFAULT_ANKI_CONNECT_URL,
      secretKey: "secret",
    })
  })

  it("keeps the connection's settings and disconnecting in the menu once connected", async () => {
    answerProbes()
    const { store, card } = await renderSection((config) => {
      config.connectedApps.anki.connected = true
      config.selectionToolbar.builtInActions.dictionary.saveDestination = "anki"
      config.selectionToolbar.builtInActions.dictionary.anki = {
        enabled: true,
        deckName: "Read Frog",
        modelName: "Read Frog · Dictionary",
        mappings: [],
      }
    })
    expect(within(card).queryByRole("button", { name: t("connect") })).toBeNull()

    const trigger = within(card).getByRole("button", { name: menuLabel })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    const menu = await screen.findByRole("menu")
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([t("anki.settingsTitle"), t("disconnect")])
    fireEvent.click(within(menu).getByRole("menuitem", { name: t("disconnect") }))

    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent(t("disconnectDefaults"))
    fireEvent.click(within(dialog).getByRole("button", { name: t("disconnect") }))

    await waitFor(() =>
      expect(store.get(configFieldsAtomMap.connectedApps).anki.connected).toBe(false),
    )
    const dictionary = store.get(configFieldsAtomMap.selectionToolbar).builtInActions.dictionary
    expect(dictionary.saveDestination).toBe("notebase")
    expect(dictionary.anki?.enabled).toBe(true)
  })

  it("says what connecting does for the action a popover's link came from, then turns Anki on for it", async () => {
    answerProbes({ ok: true })
    const { store, card } = await renderSection(undefined, {
      app: "anki",
      intent: "connect",
      actionId: BUILT_IN_DICTIONARY_ACTION_ID,
    })

    expect(card).toHaveTextContent(t("connectFor"))
    fireEvent.click(within(card).getByRole("button", { name: t("connect") }))

    await waitFor(() =>
      expect(
        store.get(configFieldsAtomMap.selectionToolbar).builtInActions.dictionary.anki?.enabled,
      ).toBe(true),
    )
    expect(card).not.toHaveTextContent(t("connectFor"))
  })
})
