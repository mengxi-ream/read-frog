import { IconRefresh } from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { useState } from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/base-ui/alert-dialog"
import { Button } from "@/components/ui/base-ui/button"
import { configAtom, writeConfigAtom } from "@/utils/atoms/config"
import { backUpConfig } from "@/utils/config-sync/browser-storage"
import { clearProviderKeys } from "@/utils/config-sync/synced-parts"
import { useConfigSyncActive } from "@/utils/config-sync/use-config-sync"
import { readStoredConfig } from "@/utils/config/storage"
import { buildFreshDefaultConfig } from "@/utils/constants/config"
import { i18n } from "@/utils/i18n"
import { ConfigItem } from "../../../../components/config-item"

export function ResetConfigItem() {
  const [open, setOpen] = useState(false)
  const setConfig = useSetAtom(writeConfigAtom)
  const betaExperience = useAtomValue(configAtom).betaExperience
  const syncActive = useConfigSyncActive()
  async function resetToDefaultConfig() {
    // What was there goes into the backups first.
    const stored = await readStoredConfig()
    if (stored) await backUpConfig(stored.config)
    // The API keys and headers go too, as a value Google Drive sync takes to
    // the user's other browsers: left out, they would come back from there.
    const defaults = stored
      ? clearProviderKeys(buildFreshDefaultConfig(), stored.config)
      : buildFreshDefaultConfig()
    // A change like any other, which cloud sync sends to the other devices.
    // Beta stays as it is: turning it off here would stop sync before the
    // reset went out.
    await setConfig(syncActive ? { ...defaults, betaExperience } : defaults)
    setOpen(false)
  }

  return (
    <ConfigItem
      id="reset-config"
      title={i18n.t("options.preference.config.reset.title")}
      description={i18n.t("options.preference.config.reset.description")}
    >
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogTrigger render={<Button variant="destructive" size="sm" />}>
          <IconRefresh />
          {i18n.t("options.preference.config.reset.dialog.trigger")}
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {i18n.t("options.preference.config.reset.dialog.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {i18n.t("options.preference.config.reset.dialog.description")}
              {syncActive && <> {i18n.t("options.preference.config.reset.dialog.syncNote")}</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {i18n.t("options.preference.config.reset.dialog.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={resetToDefaultConfig}>
              {i18n.t("options.preference.config.reset.dialog.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ConfigItem>
  )
}
