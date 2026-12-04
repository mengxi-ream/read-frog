import { IconCloud, IconCloudExclamation, IconUserCheck } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useState } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/base-ui/alert"
import { Button } from "@/components/ui/base-ui/button"
import { useResolvedAccountPlan } from "@/components/user-account-menu/shared"
import { configAtom } from "@/utils/atoms/config"
import { useConfigSyncOnOpen, useConfigSyncState } from "@/utils/config-sync/use-config-sync"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"

/** Opening the popup or the options page syncs, once the plan is known. Renders nothing. */
export function ConfigSyncOnOpen() {
  useConfigSyncOnOpen(useResolvedAccountPlan())
  return null
}

/**
 * What cloud sync has to tell, in the popup and the options page: its first
 * sync, a switch to another account's settings, and a mass delete waiting for
 * the user. Nothing while Beta is off.
 */
export function ConfigSyncNotices({ className }: { className?: string }) {
  const betaEnabled = useAtomValue(configAtom).betaExperience.enabled
  const state = useConfigSyncState()
  const [busy, setBusy] = useState(false)
  if (!betaEnabled || !state) return null

  const massDelete = state.massDelete
  const accountSwitched = state.notices.accountSwitchedAt !== null
  const firstSync = state.notices.firstSync === "pending"
  if (!massDelete && !accountSwitched && !firstSync) return null

  const resolveMassDelete = async (choice: "delete" | "keep") => {
    setBusy(true)
    try {
      await sendMessage("configSyncResolveMassDelete", { choice })
    } finally {
      setBusy(false)
    }
  }
  const dismiss = (notice: "firstSync" | "accountSwitched") => {
    void sendMessage("configSyncDismissNotice", { notice }).catch(() => {})
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {massDelete && (
        <Alert variant="warning">
          <IconCloudExclamation />
          <AlertTitle>{i18n.t("configSync.massDelete.title", [massDelete.keys.length])}</AlertTitle>
          <AlertDescription>
            {i18n.t("configSync.massDelete.description")}
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void resolveMassDelete("keep")}
              >
                {i18n.t("configSync.massDelete.keep")}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => void resolveMassDelete("delete")}
              >
                {i18n.t("configSync.massDelete.delete")}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      {accountSwitched && (
        <Alert>
          <IconUserCheck />
          <AlertTitle>{i18n.t("configSync.accountSwitched")}</AlertTitle>
          <AlertDescription>
            <Button
              size="sm"
              variant="ghost"
              className="-ml-2"
              onClick={() => dismiss("accountSwitched")}
            >
              {i18n.t("configSync.dismiss")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {firstSync && (
        <Alert>
          <IconCloud />
          <AlertTitle>{i18n.t("configSync.firstSync.title")}</AlertTitle>
          <AlertDescription>
            {i18n.t("configSync.firstSync.description")}
            <Button
              size="sm"
              variant="ghost"
              className="-ml-2"
              onClick={() => dismiss("firstSync")}
            >
              {i18n.t("configSync.dismiss")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
