// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { ConfigMeta } from "@/types/config/meta"
import { createStore } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { followSelectionAtom } from "@/entrypoints/sidepanel/translate/follow-selection"
import { configSchema } from "@/types/config/config"
import { CONFIG_SCHEMA_VERSION, DEFAULT_CONFIG } from "@/utils/constants/config"
import { baseThemeModeAtom, themeModeAtom } from "../theme"

// The theme and the side panel's follow switch as the pages hold them: in the
// config since v144, in a storage item of their own before (`moved-settings.ts`).

const THEME_ITEM = "local:theme"
const FOLLOW_ITEM = "local:sidePanelFollowSelection"

async function storedConfig() {
  return (await storage.getItem<Config>("local:config"))!
}

beforeEach(async () => {
  fakeBrowser.reset()
  await storage.setItem("local:config", configSchema.parse(structuredClone(DEFAULT_CONFIG)))
  await storage.setMeta("local:config", {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    lastModifiedAt: 1,
    syncedPartsModifiedAt: 1,
  })
})

describe("the theme a page sets", () => {
  it("goes to the config, as a setting cloud sync keeps in step", async () => {
    const store = createStore()

    await store.set(themeModeAtom, "dark")

    expect(store.get(themeModeAtom)).toBe("dark")
    expect((await storedConfig()).theme).toBe("dark")
    const meta = await storage.getMeta<ConfigMeta>("local:config")
    expect(meta.syncedPartsModifiedAt).toBe(meta.lastModifiedAt)
    expect(meta.syncedPartsModifiedAt).toBeGreaterThan(1)
  })

  // Left there, the old item would still say what the theme is, and the
  // background would bring its value in over the one just set.
  it("takes the old item away when the background has not brought it in yet", async () => {
    await storage.setItem(THEME_ITEM, "light")
    const store = createStore()

    await store.set(themeModeAtom, "dark")

    expect(await storage.getItem(THEME_ITEM)).toBeNull()
    expect((await storedConfig()).theme).toBe("dark")
  })

  it("leaves the rest of the config as it is", async () => {
    const before = await storedConfig()

    await createStore().set(themeModeAtom, "light")

    expect(await storedConfig()).toEqual({ ...before, theme: "light" })
  })
})

describe("the theme a page shows", () => {
  it("is the old item's while that is there, and follows what is written after", async () => {
    await storage.setItem(THEME_ITEM, "dark")
    const store = createStore()
    const unsubscribe = store.sub(baseThemeModeAtom, () => {})

    await vi.waitFor(() => expect(store.get(themeModeAtom)).toBe("dark"))

    // The background brings it in, then another device's theme lands.
    await storage.setItem("local:config", { ...(await storedConfig()), theme: "dark" })
    await storage.removeItem(THEME_ITEM)
    await storage.setItem("local:config", { ...(await storedConfig()), theme: "light" })
    await vi.waitFor(() => expect(store.get(themeModeAtom)).toBe("light"))
    unsubscribe()
  })
})

describe("the side panel's follow switch", () => {
  it("goes to the config, and takes its old item away", async () => {
    await storage.setItem(FOLLOW_ITEM, false)
    const store = createStore()

    await store.set(followSelectionAtom, true)

    expect(store.get(followSelectionAtom)).toBe(true)
    expect((await storedConfig()).sidePanel).toEqual({
      ...DEFAULT_CONFIG.sidePanel,
      followSelection: true,
    })
    expect(await storage.getItem(FOLLOW_ITEM)).toBeNull()
  })
})
