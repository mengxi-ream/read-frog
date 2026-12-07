import type { ConfigSyncPlan } from "./scheduler"
import type { ConfigSyncState } from "./state"
import { useAtomValue } from "jotai"
import { useEffect, useRef, useState } from "react"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { sendMessage } from "@/utils/message"
import { CONFIG_SYNC_STATE_ITEM, readStoredConfigSyncState } from "./browser-storage"
import { isConfigSyncActiveIn } from "./drive"
import { isPaidConfigSyncPlan } from "./scheduler"
import { readConfigSyncState } from "./state"

/** The sync state as stored, kept current. Null until it is read. */
export function useConfigSyncState(): ConfigSyncState | null {
  const [state, setState] = useState<ConfigSyncState | null>(null)
  useEffect(() => {
    let active = true
    let changed = false
    const unwatch = storage.watch<unknown>(CONFIG_SYNC_STATE_ITEM, (value) => {
      changed = true
      if (active) setState(readConfigSyncState(value))
    })
    void readStoredConfigSyncState().then((value) => {
      // A change that came while reading is newer than what was read.
      if (active && !changed) setState(value)
    })
    return () => {
      active = false
      unwatch()
    }
  }, [])
  return state
}

/**
 * Whether cloud sync is on in this browser: Beta on, the switch on, signed in,
 * not stopped, and answered by the cloud at least once (`isConfigSyncActiveIn`).
 */
export function useConfigSyncActive(): boolean {
  const betaEnabled = useAtomValue(configAtom).betaExperience.cloudSync
  const state = useConfigSyncState()
  return state !== null && isConfigSyncActiveIn(state, betaEnabled)
}

/**
 * Opening the popup or the options page syncs (at most once a minute). Sent
 * once the plan is known, `undefined` while it loads, and again should it turn
 * paid while the page is open (the user paid in another tab and came back to
 * it). A paid plan ends a stop for the plan; a free one stops nothing, as it
 * may be a cached one from before the user paid (see `ConfigSyncGate.plan`).
 * Nothing is sent while Beta is off.
 */
export function useConfigSyncOnOpen(plan: ConfigSyncPlan | null | undefined): void {
  const betaEnabled = useAtomValue(configAtom).betaExperience.cloudSync
  const sent = useRef<"nothing" | "unpaid" | "paid">("nothing")
  useEffect(() => {
    if (!betaEnabled || plan === undefined) return
    const paid = isPaidConfigSyncPlan(plan)
    if (sent.current === "paid" || (sent.current === "unpaid" && !paid)) return
    sent.current = paid ? "paid" : "unpaid"
    void sendMessage("configSyncOpened", { plan }).catch(() => {})
  }, [betaEnabled, plan])
}
