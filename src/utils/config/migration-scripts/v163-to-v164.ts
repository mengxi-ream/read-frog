/**
 * Migration script from v163 to v164
 * - Adds `manga.originalShortcut` ("Alt+Shift+C"), the key that shows the
 *   originals of the translated manga pages and pictures while it is held.
 * - A key the reader already gave another shortcut stays with it: the new one
 *   starts empty instead.
 *
 * Idempotent: a key already present keeps its value, and a config with
 * nothing to add is returned by identity. Malformed shapes are left for the
 * schema parse that follows.
 *
 * IMPORTANT: The default is hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

const ORIGINAL_SHORTCUT = "Alt+Shift+C"

function isRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

const MODIFIER_ALIASES: Record<string, string> = {
  alt: "alt",
  option: "alt",
  opt: "alt",
  shift: "shift",
  control: "control",
  ctrl: "control",
  meta: "meta",
  cmd: "meta",
  command: "meta",
  mod: "mod",
}

// A shortcut as the keys it presses, however it is written: "Shift+Alt+s"
// and "Alt+Shift+S" give the same. Modifiers are sorted and their aliases
// folded; the last part is the key ("Alt++" is the "+" key).
function toKey(shortcut: unknown): string | null {
  if (typeof shortcut !== "string") {
    return null
  }
  let text = shortcut.trim().toLowerCase()
  if (text === "") {
    return null
  }

  let key: string
  if (text.endsWith("++")) {
    key = "+"
    text = text.slice(0, -2)
  } else {
    const lastPlus = text.lastIndexOf("+")
    key = text.slice(lastPlus + 1).trim()
    text = lastPlus === -1 ? "" : text.slice(0, lastPlus)
  }

  const modifiers = text
    .split("+")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => MODIFIER_ALIASES[part] ?? part)
  return [...[...new Set(modifiers)].sort(), key].join("+")
}

// The keys the reader's shortcuts press, as of v163. A missing optional key is
// its default, and none of those defaults is this one.
function collectTakenKeys(config: Record<string, any>): Set<string> {
  const pageTranslation = config.pageTranslation
  const selectionToolbar = config.selectionToolbar
  const inputTranslation = config.inputTranslation
  const builtInActions = isRecord(selectionToolbar?.builtInActions)
    ? Object.values(selectionToolbar.builtInActions)
    : []
  const customActions = Array.isArray(selectionToolbar?.customActions)
    ? selectionToolbar.customActions
    : []
  const shortcuts = [
    pageTranslation?.page?.shortcut,
    pageTranslation?.modeShortcut,
    // Hover and input translation listen for their keys only while they use custom ones.
    pageTranslation?.node?.hotkey === "custom" ? pageTranslation.node.shortcut : undefined,
    inputTranslation?.hotkey === "custom" ? inputTranslation.shortcut : undefined,
    selectionToolbar?.features?.translate?.shortcut,
    selectionToolbar?.features?.speak?.shortcut,
    selectionToolbar?.annotation?.shortcut,
    selectionToolbar?.annotation?.modeShortcut,
    config.videoSubtitles?.toggleShortcut,
    config.translationHub?.shortcut,
    config.difficultWords?.shortcut,
    config.sidePanel?.shortcut,
    config.sidePanel?.translateShortcut,
    ...builtInActions.map((state: any) => (isRecord(state) ? state.shortcut : undefined)),
    ...customActions.map((action: any) => (isRecord(action) ? action.shortcut : undefined)),
  ]
  return new Set(shortcuts.map(toKey).filter((key): key is string => key !== null))
}

export function migrate(oldConfig: any): any {
  if (!isRecord(oldConfig) || !isRecord(oldConfig.manga)) {
    return oldConfig
  }
  if (typeof oldConfig.manga.originalShortcut === "string") {
    return oldConfig
  }

  const isTaken = collectTakenKeys(oldConfig).has(toKey(ORIGINAL_SHORTCUT)!)
  return {
    ...oldConfig,
    manga: { ...oldConfig.manga, originalShortcut: isTaken ? "" : ORIGINAL_SHORTCUT },
  }
}
