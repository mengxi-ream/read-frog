import { formatShortcut, formatShortcutParts } from "./shortcut"

type OS = "Windows" | "MacOS" | "Linux" | "iOS" | "Android" | "Unknown"

const WINDOWS_PATTERN = /Win/i
const MACOS_PATTERN = /Mac/i
const LINUX_PATTERN = /Linux/i
const IOS_PATTERN = /iPhone|iPad|iPod|iOS/i
const ANDROID_PATTERN = /Android/i

function detectOS(): OS {
  if (typeof navigator === "undefined") return "Unknown"

  // Modern browsers expose navigator.userAgentData.platform
  const platform =
    (navigator as any).userAgentData?.platform || navigator.platform || navigator.userAgent || ""

  if (WINDOWS_PATTERN.test(platform)) return "Windows"
  if (MACOS_PATTERN.test(platform)) return "MacOS"
  if (LINUX_PATTERN.test(platform)) return "Linux"
  if (IOS_PATTERN.test(platform)) return "iOS"
  if (ANDROID_PATTERN.test(platform)) return "Android"
  return "Unknown"
}

function getHotkeyPlatform() {
  const os = detectOS()
  return os === "MacOS" ? "mac" : os === "Windows" ? "windows" : "linux"
}

export function formatHotkey(hotkey: string): string {
  return formatShortcut(hotkey, getHotkeyPlatform())
}

export function formatHotkeyParts(hotkey: string): string[] {
  return formatShortcutParts(hotkey, getHotkeyPlatform())
}

/**
 * The keys that put a screenshot of part of the screen on the clipboard, to
 * paste into Chat; null where the system has none that does it everywhere.
 */
export function getScreenshotToClipboardShortcut(): string | null {
  const os = detectOS()
  if (os === "MacOS") return "⌃⇧⌘4"
  if (os === "Windows") return "Win+Shift+S"
  return null
}

export function getCommandPaletteShortcutHint(): string {
  const os = detectOS()
  return os === "MacOS" || os === "iOS" ? "⌘K" : "Ctrl+K"
}
