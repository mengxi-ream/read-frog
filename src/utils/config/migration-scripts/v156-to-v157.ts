/**
 * Migration script from v156 to v157
 * - Adds `sidePanel.shortcut` ("Alt+Shift+S") and `sidePanel.translateShortcut`
 *   ("Alt+Shift+L"), the side panel's keys, which the page now listens for as
 *   it does for Read Frog's other shortcuts. They were the browser's own
 *   keyboard shortcuts until now, and a key the user changed there is not
 *   carried over: the browser drops it with the command, and no build can read
 *   it after that.
 * - A key the reader already gave another shortcut is not taken from it: the
 *   new one starts empty instead. That shortcut never ran before, as the
 *   browser took its keys first.
 *
 * Idempotent: a key already present keeps its value, and a config with
 * nothing to add is returned by identity. Malformed shapes are left for the
 * schema parse that follows.
 *
 * IMPORTANT: The defaults are hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

const PANEL_SHORTCUT = "Alt+Shift+S"
const TRANSLATE_SHORTCUT = "Alt+Shift+L"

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

// The keys the reader's shortcuts press, as of v156. A missing optional key is
// its default, and none of those defaults is either of the side panel's.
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
    ...builtInActions.map((state: any) => (isRecord(state) ? state.shortcut : undefined)),
    ...customActions.map((action: any) => (isRecord(action) ? action.shortcut : undefined)),
  ]
  return new Set(shortcuts.map(toKey).filter((key): key is string => key !== null))
}

export function migrate(oldConfig: any): any {
  if (!isRecord(oldConfig) || !isRecord(oldConfig.sidePanel)) {
    return oldConfig
  }

  const sidePanel = oldConfig.sidePanel
  const addPanel = typeof sidePanel.shortcut !== "string"
  const addTranslate = typeof sidePanel.translateShortcut !== "string"
  if (!addPanel && !addTranslate) {
    return oldConfig
  }

  const taken = collectTakenKeys(oldConfig)
  const keyUnlessTaken = (shortcut: string) => (taken.has(toKey(shortcut)!) ? "" : shortcut)

  return {
    ...oldConfig,
    sidePanel: {
      ...sidePanel,
      ...(addPanel && { shortcut: keyUnlessTaken(PANEL_SHORTCUT) }),
      ...(addTranslate && { translateShortcut: keyUnlessTaken(TRANSLATE_SHORTCUT) }),
    },
  }
}
