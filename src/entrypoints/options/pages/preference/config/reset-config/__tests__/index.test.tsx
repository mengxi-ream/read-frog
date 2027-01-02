// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { buildFreshDefaultConfig, CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import { readPhoneVisibility, writePhoneVisibility } from "@/utils/control-visibility"
import { ResetConfigItem } from ".."

const { calls, stored, syncActive, writes } = vi.hoisted(() => {
  // What `readStoredConfig` gives: set by each test.
  const readable: { config: unknown } = { config: null }
  return {
    calls: [] as string[],
    stored: readable,
    syncActive: { value: false },
    writes: [] as unknown[],
  }
})

vi.mock("@/utils/config-sync/use-config-sync", () => ({
  useConfigSyncActive: () => syncActive.value,
}))

vi.mock("@/utils/config/storage", () => ({
  readStoredConfig: async () => {
    calls.push("read")
    return { config: stored.config }
  },
}))

vi.mock("@/utils/config-sync/browser-storage", () => ({
  backUpConfig: async (config: unknown) => {
    calls.push(`backup ${JSON.stringify(config)}`)
  },
}))

vi.mock("@/utils/atoms/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/atoms/config")>()
  const { atom } = await import("jotai")
  return {
    ...actual,
    writeConfigAtom: atom(null, async (_get, _set, update: unknown) => {
      calls.push("write")
      writes.push(update)
    }),
  }
})

function freshConfig(): Config {
  return structuredClone(buildFreshDefaultConfig())
}

async function reset() {
  // Where the config atom reads it from once mounted.
  await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, freshConfig())
  const store = createStore()
  store.set(configAtom, freshConfig())
  render(
    <Provider store={store}>
      <ResetConfigItem />
    </Provider>,
  )
  fireEvent.click(
    screen.getByRole("button", { name: "options.preference.config.reset.dialog.trigger" }),
  )
  const confirm = await screen.findByRole("button", {
    name: "options.preference.config.reset.dialog.confirm",
  })
  return { confirm }
}

describe("ResetConfigItem", () => {
  beforeEach(() => {
    calls.length = 0
    writes.length = 0
    syncActive.value = false
    stored.config = freshConfig()
  })

  it("backs the config up before it resets it", async () => {
    const { confirm } = await reset()

    fireEvent.click(confirm)

    await waitFor(() => expect(calls).toContain("write"))
    expect(calls).toEqual(["read", `backup ${JSON.stringify(stored.config)}`, "write"])
    expect(screen.queryByText(/reset\.dialog\.syncNote/)).not.toBeInTheDocument()
  })

  it("says the reset goes to the other devices while cloud sync is on", async () => {
    syncActive.value = true
    const { confirm } = await reset()

    expect(
      screen.getByText(/options\.preference\.config\.reset\.dialog\.syncNote/),
    ).toBeInTheDocument()
    fireEvent.click(confirm)

    await waitFor(() => expect(calls).toContain("write"))
    const written = writes[0] as Config
    expect(written.selectionToolbar.customActions).toEqual([])
  })

  it("shows again what this phone had hidden", async () => {
    const userAgent = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue("Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0")
    const hidden = { visible: false, hiddenSites: ["*.example.com"] }
    await writePhoneVisibility({
      floatingButton: hidden,
      selectionToolbar: hidden,
      floatingButtonLocked: false,
    })
    const { confirm } = await reset()

    fireEvent.click(confirm)

    const shown = { visible: true, hiddenSites: [] }
    await waitFor(async () =>
      expect(await readPhoneVisibility()).toEqual({
        floatingButton: shown,
        selectionToolbar: shown,
        floatingButtonLocked: true,
      }),
    )
    userAgent.mockRestore()
  })

  // Left out, they would come back from the user's other browsers through
  // Google Drive sync, which takes only a value as a removal.
  it("clears the API keys and headers the providers had", async () => {
    const config = freshConfig()
    // A default provider an older install started with, which fresh installs
    // no longer do.
    config.providersConfig.push({
      ...DEFAULT_PROVIDER_CONFIG.ifapi,
      apiKey: "sk-old",
      headers: { "X-Team": "1" },
    })
    stored.config = config
    const { confirm } = await reset()

    fireEvent.click(confirm)

    await waitFor(() => expect(calls).toContain("write"))
    const written = writes[0] as Config
    expect(written.providersConfig.map((provider) => provider.id)).toEqual(
      buildFreshDefaultConfig().providersConfig.map((provider) => provider.id),
    )
    for (const provider of written.providersConfig) {
      expect((provider as Record<string, unknown>).apiKey || undefined).toBeUndefined()
      expect(provider).not.toHaveProperty("headers.X-Team")
    }
  })
})
