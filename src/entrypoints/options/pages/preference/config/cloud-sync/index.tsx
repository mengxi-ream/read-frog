import type { ReactNode } from "react"
import type { ConfigSyncPlan } from "@/utils/config-sync/scheduler"
import type { ConfigSyncRequestOutcome } from "@/utils/config-sync/service"
import type { ConfigSyncState } from "@/utils/config-sync/state"
import { useAtomValue } from "jotai"
import { useState } from "react"
import { PlanBadge } from "@/components/badges/plan-badge"
import { ConfigSyncNotices } from "@/components/config-sync/config-sync-notices"
import { Button } from "@/components/ui/base-ui/button"
import { Switch } from "@/components/ui/base-ui/switch"
import { toastManager } from "@/components/ui/base-ui/toast"
import {
  ACCOUNT_STATE,
  useResolvedAccountPlan,
  useUserAccountMenu,
} from "@/components/user-account-menu/shared"
import { configAtom } from "@/utils/atoms/config"
import { isLockedRecord } from "@/utils/config-sync/changes"
import { useConfigSyncState } from "@/utils/config-sync/use-config-sync"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { ConfigItem } from "../../../../components/config-item"

const PREFIX = "options.preference.config.cloudSync"

type ResultKey =
  `${typeof PREFIX}.result.${"signedOut" | "subscription" | "rateLimited" | "outdated" | "failed"}`

/** What each failure tells the user; any other failure is a plain "failed, will retry". */
const RESULT_KEYS: Partial<Record<string, ResultKey>> = {
  signed_out: `${PREFIX}.result.signedOut`,
  subscription: `${PREFIX}.result.subscription`,
  rate_limited: `${PREFIX}.result.rateLimited`,
  outdated: `${PREFIX}.result.outdated`,
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString()
}

/** What a press of "Sync now" came to, as a toast. */
function showOutcome(outcome: ConfigSyncRequestOutcome, state: ConfigSyncState | null) {
  if (outcome.status === "synced") {
    toastManager.add({ type: "success", title: i18n.t(`${PREFIX}.result.synced`) })
    return
  }
  const kind =
    outcome.status === "failed"
      ? outcome.kind
      : outcome.reason === "free_plan"
        ? "subscription"
        : outcome.reason === "stopped"
          ? (state?.stop?.reason ?? "failed")
          : outcome.reason
  const key: ResultKey = RESULT_KEYS[kind] ?? `${PREFIX}.result.failed`
  toastManager.add({ type: "error", title: i18n.t(key) })
}

/** The lines under the description that say what is wrong, if anything. */
function statusLines(state: ConfigSyncState, now: number): string[] {
  const lines: string[] = []
  if (state.stop?.reason === "outdated") lines.push(i18n.t(`${PREFIX}.status.outdated`))
  if (state.stop?.reason === "signed_out") lines.push(i18n.t(`${PREFIX}.status.signedOut`))
  if (state.rateLimitedUntil !== null && state.rateLimitedUntil > now) {
    lines.push(i18n.t(`${PREFIX}.status.rateLimited`, [formatTime(state.rateLimitedUntil)]))
  } else if (state.stop === null && state.lastError && state.nextRetryAt !== null) {
    lines.push(i18n.t(`${PREFIX}.status.retry`, [formatTime(state.nextRetryAt)]))
  }
  const parked = Object.values(state.parked)
  if (parked.some((entry) => entry.reason === "limit")) lines.push(i18n.t(`${PREFIX}.status.limit`))
  // A change the cloud would not read (a value nested too deep, say) is left
  // out like one too large.
  if (parked.some((entry) => entry.reason === "too_large" || entry.reason === "invalid")) {
    lines.push(i18n.t(`${PREFIX}.status.tooLarge`))
  }
  const keys = new Set([...Object.keys(state.base), ...Object.keys(state.unlandable)])
  const locked = [...keys].filter((key) => isLockedRecord(state, key)).length
  if (locked > 0) lines.push(i18n.t(`${PREFIX}.status.locked`, [locked]))
  return lines
}

/**
 * "Cloud sync" in Preference › Config, beside Google Drive. Only with Beta on,
 * for now.
 */
export function CloudSyncConfigItem() {
  const betaEnabled = useAtomValue(configAtom).betaExperience.cloudSync
  return betaEnabled ? <CloudSync /> : null
}

function CloudSync() {
  const account = useUserAccountMenu()
  const plan = useResolvedAccountPlan()
  const state = useConfigSyncState()
  const [syncing, setSyncing] = useState(false)
  // When the page opened: a rate limit that ended before it is not shown.
  const [openedAt] = useState(Date.now)

  const signedIn = account.state === ACCOUNT_STATE.AUTHED
  const knownPlan: ConfigSyncPlan | null = plan ?? null

  const syncNow = async () => {
    setSyncing(true)
    try {
      showOutcome(await sendMessage("configSyncNow", { plan: knownPlan }), state)
    } catch {
      toastManager.add({ type: "error", title: i18n.t(`${PREFIX}.result.failed`) })
    } finally {
      setSyncing(false)
    }
  }

  const setEnabled = async (enabled: boolean) => {
    const outcome = await sendMessage("configSyncSetEnabled", { enabled, plan: knownPlan }).catch(
      () => null,
    )
    if (outcome && outcome.status !== "synced") showOutcome(outcome, state)
  }

  const title = i18n.t(`${PREFIX}.title`)
  // Without the plan, the Pro mark leads to it; with it, it only says so.
  const lacksPlan = account.state === ACCOUNT_STATE.GUEST || plan === "free"

  let control: ReactNode = null
  if (account.state === ACCOUNT_STATE.GUEST) {
    control = (
      <Button ref={account.logInAnchorRef} variant="outline" size="sm" onClick={account.logIn}>
        {i18n.t(`${PREFIX}.signIn`)}
      </Button>
    )
  } else if (signedIn) {
    // The same controls on every plan: on Free they are there, off and
    // disabled (the switch's own value stays as it was).
    const ready = plan !== undefined && state !== null
    const on = plan !== "free" && (state?.enabled ?? false)
    control = (
      <div className="flex flex-col items-end gap-1.5">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={syncNow} disabled={!ready || !on || syncing}>
            {syncing ? (
              <span className="shimmer">{i18n.t(`${PREFIX}.syncing`)}</span>
            ) : (
              i18n.t(`${PREFIX}.syncNow`)
            )}
          </Button>
          <Switch
            aria-label={title}
            checked={on}
            disabled={!ready || plan === "free"}
            onCheckedChange={(enabled) => void setEnabled(enabled)}
          />
        </div>
        {ready && on && (
          <span className="text-xs whitespace-nowrap text-muted-foreground">
            {state.lastSyncAt === null
              ? i18n.t(`${PREFIX}.never`)
              : i18n.t(`${PREFIX}.lastSync`, [formatTime(state.lastSyncAt)])}
          </span>
        )}
      </div>
    )
  }

  const status = signedIn && plan !== "free" && state?.enabled ? statusLines(state, openedAt) : []

  return (
    <ConfigItem
      id="cloud-sync"
      title={
        <span className="inline-flex items-center gap-1.5">
          {title}
          <PlanBadge
            plan="pro"
            {...(lacksPlan && { upgradeTooltip: i18n.t(`${PREFIX}.upgradeTooltip`) })}
          />
        </span>
      }
      description={
        <div className="flex flex-col gap-2">
          <span>{i18n.t(`${PREFIX}.description`)}</span>
          {account.state === ACCOUNT_STATE.GUEST && (
            <span className="text-xs">{i18n.t(`${PREFIX}.signInHint`)}</span>
          )}
          {status.map((line) => (
            <span key={line} className="text-xs text-warning">
              {line}
            </span>
          ))}
          {signedIn && <ConfigSyncNotices className="mt-1" />}
        </div>
      }
    >
      {control}
    </ConfigItem>
  )
}
