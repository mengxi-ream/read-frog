// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { buildFreshDefaultConfig, CONFIG_STORAGE_KEY } from "@/utils/constants/config"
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

function withBeta(enabled: boolean): Config {
  const config = structuredClone(buildFreshDefaultConfig())
  config.betaExperience = { ...config.betaExperience, cloudSync: enabled }
  return config
}

async function reset(beta: boolean) {
  // Where the config atom reads it from once mounted.
  await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, withBeta(beta))
  const store = createStore()
  store.set(configAtom, withBeta(beta))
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
    stored.config = withBeta(false)
  })

  it("backs the config up before it resets it", async () => {
    const { confirm } = await reset(false)

    fireEvent.click(confirm)

    await waitFor(() => expect(calls).toContain("write"))
    expect(calls).toEqual(["read", `backup ${JSON.stringify(stored.config)}`, "write"])
    expect((writes[0] as Config).betaExperience.cloudSync).toBe(false)
    expect(screen.queryByText(/reset\.dialog\.syncNote/)).not.toBeInTheDocument()
  })

  it("says the reset goes to the other devices, and keeps Beta on, while cloud sync is on", async () => {
    syncActive.value = true
    const { confirm } = await reset(true)

    expect(
      screen.getByText(/options\.preference\.config\.reset\.dialog\.syncNote/),
    ).toBeInTheDocument()
    fireEvent.click(confirm)

    await waitFor(() => expect(calls).toContain("write"))
    const written = writes[0] as Config
    expect(written.betaExperience.cloudSync).toBe(true)
    expect(written.selectionToolbar.customActions).toEqual([])
  })

  // Left out, they would come back from the user's other browsers through
  // Google Drive sync, which takes only a value as a removal.
  it("clears the API keys and headers the providers had", async () => {
    const config = withBeta(false)
    config.providersConfig = config.providersConfig.map((provider) =>
      provider.id === "openai-default"
        ? { ...provider, apiKey: "sk-old", headers: { "X-Team": "1" } }
        : provider,
    )
    const withKeys = config.providersConfig.find((provider) => provider.id === "openai-default")
    const without = config.providersConfig.find((provider) => provider.id !== "openai-default")
    stored.config = config
    const { confirm } = await reset(false)

    fireEvent.click(confirm)

    await waitFor(() => expect(calls).toContain("write"))
    const written = writes[0] as Config
    const cleared = written.providersConfig.find((provider) => provider.id === withKeys!.id)
    expect(cleared).toMatchObject({ apiKey: "", headers: {} })
    const untouched = written.providersConfig.find((provider) => provider.id === without!.id)
    expect(untouched).not.toHaveProperty("apiKey")
    expect(untouched).not.toHaveProperty("headers")
  })
})
