/**
 * Migration script from v143 to v144.
 *
 * Adds two settings that were storage items of their own until now:
 *
 * - `theme`: "system", "light" or "dark".
 * - `sidePanel.followSelection`: whether the side panel's Translate tool
 *   translates each new selection on the page.
 *
 * Both start at their defaults here. A migration sees the config only, so the
 * values a browser had in the old storage items are brought in by the
 * background right after (`adoptMovedSettings`).
 *
 * Each is added only where it is missing: a UI context that loaded ahead of
 * this migration and saved a setting has stored them already, with the config
 * still marked v143. A config that has both is returned by identity.
 *
 * IMPORTANT: This is a frozen snapshot. It imports nothing from the evolving
 * application code.
 */

function isObject(value: any): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isObject(oldConfig)) {
    return oldConfig
  }

  const hasTheme = typeof oldConfig.theme === "string"
  const sidePanel = oldConfig.sidePanel
  const hasFollowSelection = isObject(sidePanel) && typeof sidePanel.followSelection === "boolean"
  if (hasTheme && hasFollowSelection) {
    return oldConfig
  }

  return {
    ...oldConfig,
    ...(!hasTheme && { theme: "system" }),
    ...(!hasFollowSelection && {
      sidePanel: { ...(isObject(sidePanel) ? sidePanel : {}), followSelection: false },
    }),
  }
}
