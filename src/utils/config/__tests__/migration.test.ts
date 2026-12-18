import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { CONFIG_SCHEMA_VERSION, DEFAULT_CONFIG } from "@/utils/constants/config"
import { i18n } from "@/utils/i18n"
import { ConfigVersionTooNewError } from "../errors"
import { buildMigrationRegistry, migrateConfig, migrateConfigWithRepairs } from "../migration"

const migration = (value: unknown) => value

describe("buildMigrationRegistry", () => {
  it("orders an otherwise valid contiguous chain by target version", () => {
    const first = (value: unknown) => ({ first: value })
    const second = (value: unknown) => ({ second: value })

    expect(
      buildMigrationRegistry(
        {
          "./migration-scripts/v002-to-v003.ts": second,
          "./migration-scripts/v001-to-v002.ts": first,
        },
        1,
        3,
      ),
    ).toEqual({ 2: first, 3: second })
  })

  it("rejects invalid filenames", () => {
    expect(() => buildMigrationRegistry({ "./migration-scripts/bad.ts": migration }, 1, 2)).toThrow(
      "Invalid migration filename",
    )
  })

  it("rejects an empty migration registry", () => {
    expect(() => buildMigrationRegistry({}, 1, 2)).toThrow("No config migration scripts found")
  })

  it("rejects migration files that skip a version", () => {
    expect(() =>
      buildMigrationRegistry({ "./migration-scripts/v001-to-v003.ts": migration }, 1, 3),
    ).toThrow("Invalid migration step")
  })

  it("rejects duplicate target versions before building the record", () => {
    expect(() =>
      buildMigrationRegistry(
        {
          "./one/v001-to-v002.ts": migration,
          "./two/v001-to-v002.ts": migration,
        },
        1,
        2,
      ),
    ).toThrow("Duplicate migration target version: v2")
  })

  it("rejects a discontinuous chain", () => {
    expect(() =>
      buildMigrationRegistry(
        {
          "./migration-scripts/v001-to-v002.ts": migration,
          "./migration-scripts/v003-to-v004.ts": migration,
        },
        1,
        4,
      ),
    ).toThrow("Discontinuous migration chain")
  })

  it("rejects chains with missing start or end versions", () => {
    expect(() =>
      buildMigrationRegistry({ "./migration-scripts/v002-to-v003.ts": migration }, 1, 3),
    ).toThrow("Migration chain starts at v2; expected v1")

    expect(() =>
      buildMigrationRegistry({ "./migration-scripts/v001-to-v002.ts": migration }, 1, 3),
    ).toThrow("Migration chain ends at v2; expected v3")
  })
})

describe("migrateConfig", () => {
  it("should throw ConfigVersionTooNewError when schema version is newer than current", async () => {
    const futureVersion = CONFIG_SCHEMA_VERSION + 1
    const config = {}

    await expect(migrateConfig(config, futureVersion)).rejects.toThrow(ConfigVersionTooNewError)
  })

  // Import, Google Drive and backups all come through here: a newer config is
  // refused, never repaired or reset, because this version cannot know what
  // its newer parts mean.
  it("refuses a config from a newer version even when it would parse", async () => {
    await expect(
      migrateConfigWithRepairs(structuredClone(DEFAULT_CONFIG), CONFIG_SCHEMA_VERSION + 1),
    ).rejects.toThrow(ConfigVersionTooNewError)
  })

  it("repairs the part of a config that fails instead of refusing all of it", async () => {
    const config = { ...structuredClone(DEFAULT_CONFIG), floatingButton: "on" }

    const { config: migrated, repairs } = await migrateConfigWithRepairs(
      config,
      CONFIG_SCHEMA_VERSION,
    )

    expect(migrated).toEqual(
      await migrateConfig(structuredClone(DEFAULT_CONFIG), CONFIG_SCHEMA_VERSION),
    )
    expect(repairs).toMatchObject([{ path: "floatingButton", kind: "default" }])
  })

  // An empty file, or a snippet of a config: read as one, the parts it lacks
  // would be the defaults, and replace what the user has in them.
  it.each([
    ["null", null],
    ["a list", []],
    ["a string", "config"],
    ["an empty object", {}],
    ["only custom actions", { selectionToolbar: { customActions: [] } }],
  ])("refuses a value that is not a whole config: %s", async (_name, value) => {
    await expect(migrateConfigWithRepairs(value, CONFIG_SCHEMA_VERSION)).rejects.toThrow(
      i18n.t("options.configMigration.validationError"),
    )
  })

  it("refuses a config without one of its parts", async () => {
    const { providersConfig: _providers, ...config } = structuredClone(DEFAULT_CONFIG)

    await expect(migrateConfigWithRepairs(config, CONFIG_SCHEMA_VERSION)).rejects.toThrow(
      `${i18n.t("options.configMigration.validationError")}: providersConfig`,
    )
  })
})

// Before v144 the theme and the side panel's follow switch were storage items
// of their own (`moved-settings.ts`): a config that old says nothing of them.
describe("a config from before v144 brought from elsewhere", () => {
  beforeEach(async () => {
    fakeBrowser.reset()
    await storage.setItem("local:config", {
      ...structuredClone(DEFAULT_CONFIG),
      theme: "dark",
      sidePanel: { followSelection: true },
    })
  })

  it("keeps this browser's theme and follow switch", async () => {
    const { theme: _theme, sidePanel: _sidePanel, ...before144 } = structuredClone(DEFAULT_CONFIG)

    const { config, repairs } = await migrateConfigWithRepairs(before144, 143)

    expect(config.theme).toBe("dark")
    expect(config.sidePanel).toEqual({ ...DEFAULT_CONFIG.sidePanel, followSelection: true })
    expect(repairs).toEqual([])
  })

  it("takes them from a config that holds them", async () => {
    const incoming = { ...structuredClone(DEFAULT_CONFIG), theme: "light" as const }

    const { config } = await migrateConfigWithRepairs(incoming, CONFIG_SCHEMA_VERSION)

    expect(config.theme).toBe("light")
    expect(config.sidePanel).toEqual({ ...DEFAULT_CONFIG.sidePanel, followSelection: false })
  })
})
