import { hasGoogleDriveSyncSetting } from "@/utils/google-drive/auth"

/** What the row that opens the page says, and what the search finds it by: only what is on it. */
export const MANUAL_SYNC_DESCRIPTION_KEY = hasGoogleDriveSyncSetting()
  ? "options.preference.config.manualSyncPage.description"
  : "options.preference.config.manualSync.description"
