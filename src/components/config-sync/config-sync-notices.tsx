import { IconUserCheck } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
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
 * What cloud sync has to tell, in the popup and the options page: a switch to
 * another account's settings. Nothing while Beta is off.
 */
export function ConfigSyncNotices({ className }: { className?: string }) {
  const betaEnabled = useAtomValue(configAtom).betaExperience.cloudSync
  const state = useConfigSyncState()
  if (!betaEnabled || !state || state.notices.accountSwitchedAt === null) return null

  const dismiss = () => {
    void sendMessage("configSyncDismissNotice", { notice: "accountSwitched" }).catch(() => {})
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Alert>
        <IconUserCheck />
        <AlertTitle>{i18n.t("configSync.accountSwitched")}</AlertTitle>
        <AlertDescription>
          <Button size="sm" variant="ghost" className="-ml-2" onClick={dismiss}>
            {i18n.t("configSync.dismiss")}
          </Button>
        </AlertDescription>
      </Alert>
    </div>
  )
}
