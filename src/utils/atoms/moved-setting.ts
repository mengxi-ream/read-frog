import type { MovedSetting } from "@/utils/config/moved-settings"
import { atom } from "jotai"
import {
  forgetLegacyItem,
  readMovedSetting,
  watchMovedSetting,
} from "@/utils/config/moved-settings"
import { createLogger } from "@/utils/logging/logger"
import { writeConfigAtom } from "./config"

const log = createLogger("atoms/moved-setting")

/**
 * Atoms for a setting that moved into the config at v144 (`moved-settings.ts`).
 * `base` holds the value, for hydration before anything mounts; `setting`
 * reads it and writes it to the config.
 */
export function createMovedSettingAtoms<T>(moved: MovedSetting<T>) {
  const base = atom<T>(moved.fallback)
  let writes = 0

  const setting = atom(
    (get) => get(base),
    async (get, set, next: T) => {
      const previous = get(base)
      set(base, next)
      writes++
      try {
        await forgetLegacyItem(moved)
        await set(writeConfigAtom, moved.patch(next))
      } catch (error) {
        log.error("Failed to save a setting", { item: moved.legacyItem, error })
        set(base, previous)
      } finally {
        writes--
      }
    },
  )

  base.onMount = (setAtom) => {
    // A read made while this context writes the setting may be of the storage
    // from before the write: it would put the old value back for a moment.
    const take = (value: T) => {
      if (writes === 0) setAtom(value)
    }
    const reload = () => {
      void readMovedSetting(moved).then(take, () => {})
    }
    reload()
    const unwatch = watchMovedSetting(moved, take)
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") reload()
    }
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => {
      unwatch()
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }

  return { base, setting }
}
