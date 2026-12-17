/**
 * Migration script from v154 to v155.
 *
 * - Adds `fileTranslation.enabled`, simple mode's switch for File Translation,
 *   on.
 * - The side panel leaves the beta: `sidePanel.enabled`, simple mode's switch
 *   for it, replaces `betaExperience.sidePanel`, and is on for everyone, who
 *   had the beta on or not.
 * - `floatingButton.clickAction` keeps what a click on the frog did. Installs
 *   from before 2026-02-21 still hold "panel", the default then, and a click
 *   only opened the panel with its beta on: without it the frog translated,
 *   and the options page did not offer the setting. Those configs get
 *   "translate". With the beta on, "panel" stays. The beta stays on the
 *   device, so on a device that syncs the cloud's value wins over what this
 *   made of it, at the first count of the changes after the update: its read
 *   conversion names it (`deviceMigration`, config-sync/read-conversions.ts).
 *
 * `sidePanel.enabled` and `fileTranslation.enabled` are added only where they
 * are missing: a UI context that loaded ahead of this migration and saved a
 * setting has stored them already, with the config still marked v154.
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig)) {
    return oldConfig
  }

  const oldBeta = isPlainObject(oldConfig.betaExperience) ? oldConfig.betaExperience : undefined
  const { sidePanel: hadSidePanelBeta, ...betaExperience } = oldBeta ?? {}

  const sidePanel = isPlainObject(oldConfig.sidePanel) ? oldConfig.sidePanel : {}
  const fileTranslation = isPlainObject(oldConfig.fileTranslation) ? oldConfig.fileTranslation : {}
  const floatingButton = isPlainObject(oldConfig.floatingButton)
    ? oldConfig.floatingButton
    : undefined
  // `=== false`, not `!== true`: a run on this migration's own output, which has no beta switch
  // left, must keep the click as it is (init stores the config and its version apart). A config
  // that reaches v154 has the switch: v141-to-v142 writes it, and the schema defaults it.
  const clicksTranslated = floatingButton?.clickAction === "panel" && hadSidePanelBeta === false

  return {
    ...oldConfig,
    ...(oldBeta && { betaExperience }),
    sidePanel: {
      ...sidePanel,
      enabled: typeof sidePanel.enabled === "boolean" ? sidePanel.enabled : true,
    },
    fileTranslation: {
      ...fileTranslation,
      enabled: typeof fileTranslation.enabled === "boolean" ? fileTranslation.enabled : true,
    },
    ...(clicksTranslated && { floatingButton: { ...floatingButton, clickAction: "translate" } }),
  }
}
