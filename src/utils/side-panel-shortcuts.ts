import type { SidePanelCommandId } from "./constants/side-panel-commands"
import type { HotkeyPlatform } from "./shortcut"
import { useEffect, useState } from "react"
import { SIDE_PANEL_COMMANDS } from "./constants/side-panel-commands"
import { formatHotkey, formatHotkeyParts } from "./os"
import { normalizeShortcut } from "./shortcut"

/** A side panel command's key as the browser has it now. */
export interface BrowserShortcut {
  /** In Read Frog's format, for key caps and the clash check; empty when it can't be read. */
  shortcut: string
  /** The browser's own text for it, shown when it can't be read; empty when no key is set. */
  text: string
}

export type SidePanelShortcuts = Record<SidePanelCommandId, BrowserShortcut>

/** One entry of `commands.getAll()`. */
export interface BrowserCommand {
  name?: string
  shortcut?: string
}

// Chrome on a Mac writes a command's keys as these symbols, with no separator: "⌥⇧S", "⇧⌘,".
const MAC_MODIFIER_SYMBOLS: Record<string, string> = {
  "⌃": "Control",
  "⌥": "Alt",
  "⇧": "Shift",
  "⌘": "Meta",
}

// The manifest's names, which Firefox gives back as they are. Chrome off a Mac names the keys
// in its interface language, so these only in English; another language's names ("Umschalt")
// are kept as the browser's text. A manifest's "Ctrl" is Command on a Mac, as Read Frog's
// "Mod" is; "MacCtrl" is Control.
const MODIFIER_NAMES: Record<string, string> = {
  ctrl: "Mod",
  command: "Meta",
  macctrl: "Control",
  alt: "Alt",
  shift: "Shift",
}

const KEY_NAMES: Record<string, string> = {
  comma: ",",
  period: ".",
  space: "Space",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  "↑": "ArrowUp",
  "↓": "ArrowDown",
  "←": "ArrowLeft",
  "→": "ArrowRight",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  insert: "Insert",
  delete: "Delete",
}

function toKey(name: string): string | null {
  if (/^[a-z0-9]$/i.test(name)) return name.toUpperCase()
  if (/^f(?:[1-9]|1[0-2])$/i.test(name)) return name.toUpperCase()
  if (name === "," || name === ".") return name
  return KEY_NAMES[name.toLowerCase()] ?? null
}

function splitMacSymbols(text: string): string[] | null {
  const parts: string[] = []
  let rest = text
  while (rest && MAC_MODIFIER_SYMBOLS[rest[0]!]) {
    parts.push(MAC_MODIFIER_SYMBOLS[rest[0]!]!)
    rest = rest.slice(1)
  }
  if (parts.length === 0) return null
  const key = toKey(rest)
  return key ? [...parts, key] : null
}

function splitNames(text: string): string[] | null {
  const names = text.split("+").map((name) => name.trim())
  const key = toKey(names.pop() ?? "")
  if (!key) return null
  const modifiers = names.map((name) => MODIFIER_NAMES[name.toLowerCase()])
  if (modifiers.some((modifier) => !modifier)) return null
  return [...(modifiers as string[]), key]
}

/** A command's shortcut text from `commands.getAll()`, in Read Frog's format. */
export function parseBrowserShortcut(
  text: string | undefined,
  platform?: HotkeyPlatform,
): BrowserShortcut {
  const trimmed = text?.trim() ?? ""
  if (!trimmed) return { shortcut: "", text: "" }
  const parts = splitMacSymbols(trimmed) ?? splitNames(trimmed)
  const shortcut = parts ? normalizeShortcut(parts.join("+"), platform) : null
  return { shortcut: shortcut ?? "", text: trimmed }
}

/** The keys as key caps: as Read Frog writes keys when it can read them, else the browser's text. */
export function getBrowserShortcutParts(shortcut: BrowserShortcut | undefined): string[] {
  if (shortcut?.shortcut) return formatHotkeyParts(shortcut.shortcut)
  return shortcut?.text ? [shortcut.text] : []
}

/** The keys as one line of text: as Read Frog writes keys when it can read them. */
export function formatBrowserShortcut(shortcut: BrowserShortcut | undefined): string {
  if (shortcut?.shortcut) return formatHotkey(shortcut.shortcut)
  return shortcut?.text ?? ""
}

export function readSidePanelShortcuts(
  commands: BrowserCommand[],
  platform?: HotkeyPlatform,
): SidePanelShortcuts {
  const find = (name: string) =>
    parseBrowserShortcut(commands.find((command) => command.name === name)?.shortcut, platform)
  return {
    panel: find(SIDE_PANEL_COMMANDS.panel),
    translate: find(SIDE_PANEL_COMMANDS.translate),
  }
}

/**
 * The side panel commands' keys, read again whenever the page gets focus back: the user
 * changes them in the browser's own settings, in another tab, and nothing says when. Not read
 * while `enabled` is false.
 */
export function useSidePanelShortcuts(
  getCommands: () => Promise<BrowserCommand[]>,
  enabled = true,
): SidePanelShortcuts | null {
  const [shortcuts, setShortcuts] = useState<SidePanelShortcuts | null>(null)

  useEffect(() => {
    if (!enabled) return undefined
    let current = true
    const load = async () => {
      try {
        const next = readSidePanelShortcuts(await getCommands())
        if (current) setShortcuts(next)
      } catch {
        // No keys to show: the page then reads as if none were set.
      }
    }
    void load()
    window.addEventListener("focus", load)
    return () => {
      current = false
      window.removeEventListener("focus", load)
    }
  }, [getCommands, enabled])

  return enabled ? shortcuts : null
}
