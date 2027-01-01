import { ConfigDetailSection } from "@/entrypoints/options/components/config-detail-section"
import { PageLayout } from "@/entrypoints/options/components/page-layout"
import { hasGoogleDriveSyncSetting } from "@/utils/google-drive/auth"
import { i18n } from "@/utils/i18n"
import { GoogleDriveSyncConfigItem } from "../google-drive-sync"
import { ManualConfigSyncConfigItems } from "../manual-config-sync"

export function ManualSyncPage() {
  return (
    <PageLayout
      title={i18n.t("options.preference.title")}
      description={i18n.t("options.preference.pageDescription")}
    >
      <ConfigDetailSection
        backTo="/preference"
        title={
          <span id="manual-sync">{i18n.t("options.preference.config.manualSyncPage.title")}</span>
        }
      >
        {hasGoogleDriveSyncSetting() && <GoogleDriveSyncConfigItem />}
        <ManualConfigSyncConfigItems />
      </ConfigDetailSection>
    </PageLayout>
  )
}
