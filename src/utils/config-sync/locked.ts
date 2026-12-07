import { atom } from "jotai"
import { storage } from "#imports"
import { CONFIG_SYNC_LOCKED_STORAGE_KEY } from "./constants"

// The records that need a newer build ("Available after update"): made or
// changed by a newer version on another device. While sync is on (Beta and
// the switch), the options page does not edit them, and the action panel
// (`custom-action-panel.tsx`) neither runs an action of them nor offers to
// change its provider; the save suggestion does not check, and runs one. The background keeps their record
// keys under their own storage key, so the pages that run or list them read a
// short list, never the sync state; with sync off the list is empty.

export const CONFIG_SYNC_LOCKED_ITEM = `local:${CONFIG_SYNC_LOCKED_STORAGE_KEY}` as const

/** The record keys of the locked records, kept current while something reads it. */
export const configSyncLockedAtom = atom<ReadonlySet<string>>(new Set<string>())

configSyncLockedAtom.onMount = (setAtom) => {
  let active = true
  let changed = false
  const unwatch = storage.watch<string[]>(CONFIG_SYNC_LOCKED_ITEM, (keys) => {
    changed = true
    if (active) setAtom(new Set(keys ?? []))
  })
  void storage.getItem<string[]>(CONFIG_SYNC_LOCKED_ITEM).then((keys) => {
    if (active && !changed) setAtom(new Set(keys ?? []))
  })
  return () => {
    active = false
    unwatch()
  }
}

/** A custom or built-in action that needs a newer build. */
export function isLockedAction(locked: ReadonlySet<string>, actionId: string): boolean {
  return locked.has(`ai_action/${actionId}`) || locked.has(`builtin_action/${actionId}`)
}

/** A provider that needs a newer build. */
export function isLockedProvider(locked: ReadonlySet<string>, providerId: string): boolean {
  return locked.has(`provider/${providerId}`)
}
