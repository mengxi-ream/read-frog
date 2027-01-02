/**
 * Migration script from v167 to v168.
 *
 * On phones and tablets, a click on the frog keeps translating the page. The
 * side panel did not show there, so a stored `floatingButton.clickAction` of
 * "panel" (the default) opened nothing: the frog translated, and no page
 * offered the setting. Now that the panel shows there too, those configs get
 * "translate". New installs open the panel, as on a computer.
 *
 * Whether this is a phone is what only the device knows, so on a device that
 * syncs the cloud's value wins over what this made of it, at the first count
 * of the changes after the update: its read conversion names it
 * (`deviceMigration`, config-sync/read-conversions.ts).
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

/** utils/side-panel.ts's `isPhoneOrTabletBrowser`, as of v168. */
export function isPhoneOrTablet(): boolean {
  const { navigator } = globalThis as {
    navigator?: {
      userAgent?: string
      userAgentData?: { mobile?: boolean; platform?: string }
      maxTouchPoints?: number
      platform?: string
    }
  }
  const uaData = navigator?.userAgentData
  if (uaData?.mobile || uaData?.platform === "Android") return true
  const userAgent = navigator?.userAgent ?? ""
  if (/\b(?:Android|iPhone|iPad|iPod)\b/.test(userAgent)) return true
  return (
    (navigator?.maxTouchPoints ?? 0) > 1 &&
    (/\bMacintosh\b/.test(userAgent) || navigator?.platform === "Linux armv81")
  )
}

export function migrate(oldConfig: any): any {
  if (
    !isPlainObject(oldConfig) ||
    !isPlainObject(oldConfig.floatingButton) ||
    oldConfig.floatingButton.clickAction !== "panel" ||
    !isPhoneOrTablet()
  ) {
    return oldConfig
  }
  return {
    ...oldConfig,
    floatingButton: { ...oldConfig.floatingButton, clickAction: "translate" },
  }
}
