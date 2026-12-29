import type { HotkeyChord } from "@tanstack/hotkeys"
import { HotkeyManager } from "@tanstack/hotkeys"
import { getLocalConfig } from "@/utils/config/storage"
import { getSidePanelShortcuts } from "@/utils/constants/side-panel-shortcuts"
import { sendMessage } from "@/utils/message"
import { isShortcutEmpty, isValidShortcut } from "@/utils/shortcut"
import { isSidePanelEnabled } from "@/utils/side-panel"

const HOTKEY_OPTIONS = { ignoreInputs: true, preventDefault: true, stopPropagation: true }

/**
 * The side panel's keys on a page: one opens or closes the panel for the tab, the other opens it
 * on Translate. Each asks the background at once, in the key's own task: Chrome opens its panel
 * only while the user's key is being handled. Not bound while simple mode has the panel off.
 */
export async function bindSidePanelShortcutKeys() {
  const config = await getLocalConfig()
  if (!config || !isSidePanelEnabled(config)) return () => {}

  const shortcuts = getSidePanelShortcuts(config.sidePanel)
  const registrations = [
    { shortcut: shortcuts.panel, run: () => sendMessage("toggleSidePanel", undefined) },
    {
      shortcut: shortcuts.translate,
      run: () => sendMessage("openSidePanelTool", { tool: "translate" }),
    },
  ]
    .filter(({ shortcut }) => !isShortcutEmpty(shortcut) && isValidShortcut(shortcut))
    .map(({ shortcut, run }) =>
      HotkeyManager.getInstance().register(
        shortcut as HotkeyChord,
        () => void run().catch(() => {}),
        HOTKEY_OPTIONS,
      ),
    )

  return () => {
    for (const registration of registrations) registration.unregister()
  }
}
