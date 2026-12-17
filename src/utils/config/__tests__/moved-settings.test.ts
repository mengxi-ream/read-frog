import type { Config } from "@/types/config/config"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { configSchema } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  adoptMovedSettings,
  FOLLOW_SELECTION_SETTING,
  keepMovedSettings,
  readMovedSetting,
  THEME_SETTING,
  watchMovedSetting,
} from "../moved-settings"

// The theme and the side panel's follow-selection switch, which were storage
// items of their own before config v144.

const THEME_ITEM = "local:theme"
const FOLLOW_ITEM = "local:sidePanelFollowSelection"

function config(change: (config: Config) => void = () => {}): Config {
  const made = configSchema.parse(structuredClone(DEFAULT_CONFIG))
  change(made)
  return made
}

/** A stored config from before v144: it has neither setting. */
function before144(): Record<string, unknown> {
  const { theme: _theme, sidePanel: _sidePanel, ...rest } = config()
  return rest
}

beforeEach(() => {
  fakeBrowser.reset()
})

describe("reading a setting that moved into the config", () => {
  it("takes its old item while that is still there, then the config's", async () => {
    await storage.setItem(
      "local:config",
      config((made) => {
        made.theme = "light"
        made.sidePanel.followSelection = false
      }),
    )
    await storage.setItem(THEME_ITEM, "dark")
    await storage.setItem(FOLLOW_ITEM, true)
    expect(await readMovedSetting(THEME_SETTING)).toBe("dark")
    expect(await readMovedSetting(FOLLOW_SELECTION_SETTING)).toBe(true)

    await storage.removeItems([THEME_ITEM, FOLLOW_ITEM])
    expect(await readMovedSetting(THEME_SETTING)).toBe("light")
    expect(await readMovedSetting(FOLLOW_SELECTION_SETTING)).toBe(false)
  })

  it("is the default with a config from before v144 and no old item, or with no config yet", async () => {
    expect(await readMovedSetting(THEME_SETTING)).toBe("system")
    expect(await readMovedSetting(FOLLOW_SELECTION_SETTING)).toBe(false)

    await storage.setItem("local:config", before144())
    expect(await readMovedSetting(THEME_SETTING)).toBe("system")
    expect(await readMovedSetting(FOLLOW_SELECTION_SETTING)).toBe(false)
  })

  it("passes over an old item that holds no value of the setting", async () => {
    await storage.setItem(
      "local:config",
      config((made) => {
        made.theme = "light"
      }),
    )
    await storage.setItem(THEME_ITEM, "sepia")
    expect(await readMovedSetting(THEME_SETTING)).toBe("light")
  })

  it("tells a watcher of a write of the old item and of the config", async () => {
    const seen: string[] = []
    const unwatch = watchMovedSetting(THEME_SETTING, (theme) => seen.push(theme))

    await storage.setItem(THEME_ITEM, "dark")
    await vi.waitFor(() => expect(seen).toEqual(["dark"]))
    await storage.removeItem(THEME_ITEM)
    await storage.setItem(
      "local:config",
      config((made) => {
        made.theme = "light"
      }),
    )
    await vi.waitFor(() => expect(seen.at(-1)).toBe("light"))

    unwatch()
    const told = seen.length
    await storage.setItem(THEME_ITEM, "dark")
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(seen).toHaveLength(told)
  })
})

describe("bringing the old items into the config", () => {
  it("gives the config what they hold, and removes them only when asked", async () => {
    await storage.setItem(THEME_ITEM, "dark")
    await storage.setItem(FOLLOW_ITEM, true)

    const adopted = await adoptMovedSettings(config())

    expect(adopted.changed).toBe(true)
    expect(adopted.config.theme).toBe("dark")
    expect(adopted.config.sidePanel.followSelection).toBe(true)
    // Still there until the config that holds them is stored.
    expect(await storage.getItem(THEME_ITEM)).toBe("dark")
    await adopted.forget()
    expect(await storage.getItem(THEME_ITEM)).toBeNull()
    expect(await storage.getItem(FOLLOW_ITEM)).toBeNull()
  })

  it("changes nothing with no old item", async () => {
    const stored = config((made) => {
      made.theme = "light"
    })
    const adopted = await adoptMovedSettings(stored)
    expect(adopted.changed).toBe(false)
    expect(adopted.config).toBe(stored)
    await adopted.forget()
  })

  it("changes nothing with an old item that says what the config says, and still removes it", async () => {
    await storage.setItem(THEME_ITEM, "light")
    const stored = config((made) => {
      made.theme = "light"
    })
    const adopted = await adoptMovedSettings(stored)
    expect(adopted.changed).toBe(false)
    await adopted.forget()
    expect(await storage.getItem(THEME_ITEM)).toBeNull()
  })

  it("removes an old item that holds no value of the setting, and leaves the config's", async () => {
    await storage.setItem(THEME_ITEM, "sepia")
    const stored = config((made) => {
      made.theme = "light"
    })
    const adopted = await adoptMovedSettings(stored)
    expect(adopted.changed).toBe(false)
    expect(adopted.config.theme).toBe("light")
    await adopted.forget()
    expect(await storage.getItem(THEME_ITEM)).toBeNull()
  })

  it("leaves the rest of the side panel's settings as the config has them", async () => {
    await storage.setItem(FOLLOW_ITEM, true)
    const stored = {
      ...config(),
      sidePanel: { enabled: false, followSelection: false, later: "kept" },
    }
    const adopted = await adoptMovedSettings(stored)
    expect(adopted.config.sidePanel).toEqual({
      enabled: false,
      followSelection: true,
      later: "kept",
    })
  })
})

describe("a config from before v144 that comes from elsewhere", () => {
  // A file, a backup, Google Drive's copy: its browser kept these two apart,
  // so it says nothing of them, and the migration's default is no one's choice.
  it("keeps the theme and the follow switch this browser has", async () => {
    await storage.setItem(
      "local:config",
      config((made) => {
        made.theme = "dark"
        made.sidePanel.followSelection = true
      }),
    )
    const migrated = config()

    const kept = (await keepMovedSettings(migrated)) as Config

    expect(kept.theme).toBe("dark")
    expect(kept.sidePanel.followSelection).toBe(true)
    expect(configSchema.parse(kept)).toEqual({
      ...migrated,
      theme: "dark",
      sidePanel: { ...migrated.sidePanel, followSelection: true },
    })
  })

  it("keeps them from their old items on a browser the background has not brought them in on yet", async () => {
    await storage.setItem("local:config", before144())
    await storage.setItem(THEME_ITEM, "light")

    const kept = (await keepMovedSettings(config())) as Config

    expect(kept.theme).toBe("light")
    expect(kept.sidePanel.followSelection).toBe(false)
  })

  it("passes on what is no config", async () => {
    expect(await keepMovedSettings(null)).toBeNull()
    expect(await keepMovedSettings(["not", "a", "config"])).toEqual(["not", "a", "config"])
  })
})
