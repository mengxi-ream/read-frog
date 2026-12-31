import { atom } from "jotai"
import { storage } from "#imports"
import { CONFIG_SYNC_LOCKED_STORAGE_KEY } from "./constants"

// The AI actions, built-in actions and providers that need a newer build
// ("Available after update"): made or changed by a newer version on another
// device. While the switch is on, the pages leave them alone, as no sync
// would carry a change of them and the update lands the cloud's copy over one:
// - the options page shows them as needing an update, and does not edit them;
// - the lists that pick an action's provider (the options page's and the
//   popup's) or its shortcut, and a provider's assignments, leave them out;
// - a provider's delete leaves their provider as it is;
// - Chat makes no version of an action of them (`action-tools.ts`), and the card
//   of one neither saves it nor takes it back (`action-version-card.tsx`);
// - the action panel (`custom-action-panel.tsx`) neither runs an action of
//   them nor offers to change its provider, and the save suggestion
//   (`use-note-suggestion.ts`) does not run one: neither saves a Notebase
//   connection to it.
// The background keeps their record keys under their own storage key, so the
// pages that run or list them read a short list, never the sync state; with
// sync off the list is empty. A record of any other kind (a setting, a prompt,
// a site rule, a Built-in AI model's settings: `RecordKind.alwaysEditable`)
// is never in it: no page holds one back, and what the user changes in it
// while sync is on goes up, unless the cloud marked the record for a newer
// format (`sendsChanges` in `changes.ts`).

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
