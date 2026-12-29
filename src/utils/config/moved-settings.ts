import type { Config } from "@/types/config/config"
import type { ThemeMode } from "@/types/config/theme"
import { z } from "zod"
import { storage } from "#imports"
import { DEFAULT_THEME_MODE, themeModeSchema } from "@/types/config/theme"
import { CONFIG_STORAGE_KEY } from "../constants/config-storage-key"

// Until config v144 the theme and the side panel's follow-selection switch
// were storage items of their own. A migration sees the config only, so the
// background brings what those items hold into the config at its start
// (`adoptMovedSettings`), in the write that stores the migrated config, and
// then removes them. A page or content script can read ahead of that: while
// an item is still there it holds the setting, and the config's value is the
// default the schema or the migration gave (`readMovedSetting`).

/** The first config version that holds these settings. */
export const MOVED_SETTINGS_SCHEMA_VERSION = 144

const CONFIG_ITEM = `local:${CONFIG_STORAGE_KEY}` as const

export interface MovedSetting<T> {
  /** The storage item that held the setting before v144. */
  legacyItem: `local:${string}`
  schema: z.ZodType<T>
  fallback: T
  /** The setting in a stored config, which may be of any shape. */
  pick: (config: Record<string, unknown>) => unknown
  /** A config update that sets it. */
  patch: (value: T) => Partial<Config>
}

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export const THEME_SETTING: MovedSetting<ThemeMode> = {
  legacyItem: "local:theme",
  schema: themeModeSchema,
  fallback: DEFAULT_THEME_MODE,
  pick: (config) => config.theme,
  patch: (theme) => ({ theme }),
}

export const FOLLOW_SELECTION_SETTING: MovedSetting<boolean> = {
  legacyItem: "local:sidePanelFollowSelection",
  schema: z.boolean(),
  fallback: false,
  pick: (config) => asObject(config.sidePanel).followSelection,
  // Merged into the part the config has, here and in `writeConfigAtom`, so `enabled` stays.
  patch: (followSelection) => ({ sidePanel: { followSelection } }) as Partial<Config>,
}

const MOVED_SETTINGS: readonly MovedSetting<any>[] = [THEME_SETTING, FOLLOW_SELECTION_SETTING]

/** `config` with the parts of `patch`, each merged into the part the config has. */
function withPatch<C extends Record<string, unknown>>(config: C, patch: Partial<Config>): C {
  const next: Record<string, unknown> = { ...config }
  for (const [part, value] of Object.entries(patch)) {
    next[part] =
      value !== null && typeof value === "object" && !Array.isArray(value)
        ? { ...asObject(config[part]), ...value }
        : value
  }
  return next as C
}

function valid<T>(setting: MovedSetting<T>, value: unknown): T | undefined {
  const parsed = setting.schema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

/** The setting as this browser has it: its old item while that is still there, else the config's. */
export async function readMovedSetting<T>(setting: MovedSetting<T>): Promise<T> {
  const [legacy, config] = await storage.getItems([setting.legacyItem, CONFIG_ITEM])
  return (
    valid(setting, legacy?.value) ??
    valid(setting, setting.pick(asObject(config?.value))) ??
    setting.fallback
  )
}

/** Calls `onChange` with the setting whenever the config or its old item is written. */
export function watchMovedSetting<T>(
  setting: MovedSetting<T>,
  onChange: (value: T) => void,
): () => void {
  const reload = () => {
    void readMovedSetting(setting).then(onChange, () => {})
  }
  const unwatchLegacy = storage.watch<unknown>(setting.legacyItem, reload)
  const unwatchConfig = storage.watch<unknown>(CONFIG_ITEM, reload)
  return () => {
    unwatchLegacy()
    unwatchConfig()
  }
}

/**
 * Before a page writes the setting to the config: its old item goes, or the
 * item would still hold the setting, and the background would bring its value
 * in over the one just written.
 */
export async function forgetLegacyItem(setting: { legacyItem: `local:${string}` }): Promise<void> {
  await storage.removeItem(setting.legacyItem)
}

/**
 * `config` with what the old items still hold, and `forget`, which removes
 * those items: called once the config is stored, so the setting is never in
 * neither place.
 */
export async function adoptMovedSettings(config: Config): Promise<{
  config: Config
  changed: boolean
  forget: () => Promise<void>
}> {
  const items = await storage.getItems(MOVED_SETTINGS.map((setting) => setting.legacyItem))
  let adopted = config
  const found: `local:${string}`[] = []
  for (const [index, setting] of MOVED_SETTINGS.entries()) {
    const stored: unknown = items[index]?.value
    if (stored === null || stored === undefined) continue
    found.push(setting.legacyItem)
    const value: unknown = valid(setting, stored)
    if (value === undefined) continue
    if (valid(setting, setting.pick(adopted as Record<string, unknown>)) === value) continue
    adopted = withPatch(adopted, setting.patch(value))
  }
  return {
    config: adopted,
    changed: adopted !== config,
    forget: async () => {
      if (found.length > 0) await storage.removeItems(found)
    },
  }
}

/**
 * A config from before v144, from elsewhere (a file, a backup, Google Drive),
 * brought to this version: it says nothing of these settings, which its
 * browser kept apart, so this browser's stay as they are.
 */
export async function keepMovedSettings(migrated: unknown): Promise<unknown> {
  if (migrated === null || typeof migrated !== "object" || Array.isArray(migrated)) return migrated
  let kept = migrated as Record<string, unknown>
  for (const setting of MOVED_SETTINGS) {
    kept = withPatch(kept, setting.patch(await readMovedSetting(setting)))
  }
  return kept
}
