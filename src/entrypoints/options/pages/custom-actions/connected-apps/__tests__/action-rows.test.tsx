// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { i18n } from "@/utils/i18n"
import { justEnabledAppAtom } from "../../atoms"
import { ConnectedAppActionRows } from "../action-rows"

async function renderAnkiRows({ justEnabled }: { justEnabled: boolean }) {
  const config: Config = structuredClone(DEFAULT_CONFIG)
  config.connectedApps.anki.connected = true
  config.selectionToolbar.builtInActions.dictionary.anki = {
    enabled: true,
    deckName: "Read Frog",
    modelName: "Read Frog · Dictionary",
    createdModelFields: ["Term", "Source"],
    mappings: [],
  }
  // Stored too: the config atom reads storage again once mounted.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  if (justEnabled)
    store.set(justEnabledAppAtom, { app: "anki", actionId: BUILT_IN_DICTIONARY_ACTION_ID })
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <Provider store={store}>
        <ConnectedAppActionRows app="anki" />
      </Provider>
    </QueryClientProvider>,
  )
  const row = container.querySelector<HTMLElement>(
    `[data-action-id="${BUILT_IN_DICTIONARY_ACTION_ID}"]`,
  )!
  return { row }
}

describe("connected app action rows", () => {
  beforeEach(async () => {
    await fakeBrowser.storage.local.clear()
  })

  // A link that turned the app on for the action only makes its row stand
  // out: no badge to explain, and no undo beside the row's own switch.
  it("marks the row a link turned on by its background alone", async () => {
    const { row } = await renderAnkiRows({ justEnabled: true })

    expect(row.className).toContain("bg-accent/8")
    expect(within(row).getByRole("switch")).toBeChecked()
    expect(within(row).getByText(i18n.t("connectedApps.settings.setDefault"))).toBeInTheDocument()
    expect(within(row).getByText(i18n.t("connectedApps.settings.adjust"))).toBeInTheDocument()
    expect(
      within(row)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual([
      i18n.t("connectedApps.settings.setDefault"),
      i18n.t("connectedApps.settings.adjust"),
    ])
  })

  it("leaves other rows plain", async () => {
    const { row } = await renderAnkiRows({ justEnabled: false })

    expect(row.className).not.toContain("bg-accent/8")
    expect(screen.getAllByRole("switch")).toHaveLength(3)
  })
})
