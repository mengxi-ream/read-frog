import type { ThemeMode } from "@/types/config/theme"
import { readMovedSetting, THEME_SETTING } from "./config/moved-settings"
import { isPhoneOrTabletBrowser } from "./side-panel"

export function isDarkMode(themeMode: ThemeMode = "system"): boolean {
  if (themeMode === "system") {
    return (
      typeof window !== "undefined" &&
      (window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ?? false)
    )
  }
  return themeMode === "dark"
}

export function applyTheme(target: HTMLElement, theme: "light" | "dark") {
  target.classList.remove("light", "dark")
  target.classList.add(theme)
  // For the `touch:` variant in theme.css. Every surface's root gets its theme here.
  target.classList.toggle("touch", isPhoneOrTabletBrowser())
  target.style.colorScheme = theme
}

export async function getLocalThemeMode(): Promise<ThemeMode> {
  return readMovedSetting(THEME_SETTING)
}
