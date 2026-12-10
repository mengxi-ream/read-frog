import type { SidePanelCommandId } from "@/utils/constants/side-panel-commands"
import type { BrowserShortcut, SidePanelShortcuts } from "@/utils/side-panel-shortcuts"
import { useAtomValue } from "jotai"
import { createContext, use } from "react"
import { browser } from "#imports"
import { Button } from "@/components/ui/base-ui/button"
import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import { configAtom } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { formatHotkeyParts } from "@/utils/os"
import { isSidePanelEnabled } from "@/utils/side-panel"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { useIsDifficultWordsOpen } from "../difficult-words/access"
import {
  findShortcutOwner,
  getShortcutBindings,
  SIDE_PANEL_SHORTCUT_IDS,
} from "./shortcut-bindings"

/** The side panel commands' keys, read once for the whole Shortcuts page. */
export const SidePanelShortcutsContext = createContext<SidePanelShortcuts | null>(null)

export function useSidePanelShortcutsContext() {
  return use(SidePanelShortcutsContext)
}

export function getBrowserCommands() {
  return browser.commands.getAll()
}

/**
 * Chrome has no API to change a command's keys, so every browser sends the user to its own
 * shortcut settings, where its clash checks also run. Edge runs the Chrome build, often
 * installed from the Chrome Web Store, so only the browser itself can tell.
 */
function openShortcutSettings() {
  if (import.meta.env.BROWSER === "firefox") {
    const commands = browser.commands as typeof browser.commands & {
      openShortcutSettings?: () => Promise<void>
    }
    void commands.openShortcutSettings?.()
    return
  }
  const settings = navigator.userAgent.includes("Edg/") ? "edge" : "chrome"
  void browser.tabs.create({ url: `${settings}://extensions/shortcuts` })
}

function ShortcutKeys({ shortcut }: { shortcut: BrowserShortcut | undefined }) {
  if (shortcut?.shortcut) {
    return (
      <KbdGroup>
        {formatHotkeyParts(shortcut.shortcut).map((part) => (
          <Kbd key={part}>{part}</Kbd>
        ))}
      </KbdGroup>
    )
  }
  if (shortcut?.text) return <Kbd>{shortcut.text}</Kbd>
  return (
    <span className="text-sm text-muted-foreground">
      {i18n.t("options.shortcuts.sidePanel.notSet")}
    </span>
  )
}

const ROWS = [
  {
    command: "panel",
    title: "options.shortcuts.sidePanel.panel.title",
    description: "options.shortcuts.sidePanel.panel.description",
  },
  {
    command: "translate",
    title: "options.shortcuts.sidePanel.translate.title",
    description: "options.shortcuts.sidePanel.translate.description",
  },
] as const satisfies ReadonlyArray<{
  command: SidePanelCommandId
  title: string
  description: string
}>

/** The browser's keys for the side panel, shown here and changed in the browser's settings. */
export function SidePanelShortcutRows() {
  const config = useAtomValue(configAtom)
  const shortcuts = useSidePanelShortcutsContext()
  const bindings = getShortcutBindings(config, {
    difficultWords: useIsDifficultWordsOpen(),
    sidePanel: shortcuts,
  })
  if (!isSidePanelEnabled(config)) return null

  return (
    <ConfigSection id="side-panel-shortcuts" title={i18n.t("options.shortcuts.sidePanel.title")}>
      <p className="-mt-2 text-[13px] leading-[18px] text-pretty text-muted-foreground">
        {i18n.t("options.shortcuts.sidePanel.description")}
      </p>
      {ROWS.map((row) => {
        const shortcut = shortcuts?.[row.command]
        const id = SIDE_PANEL_SHORTCUT_IDS[row.command]
        const clash = findShortcutOwner(bindings, id, shortcut?.shortcut ?? "")
        return (
          <ConfigItem
            key={row.command}
            id={id}
            title={i18n.t(row.title)}
            description={
              <>
                {i18n.t(row.description)}
                {clash && (
                  <span className="mt-1 block text-destructive">
                    {i18n.t("options.shortcuts.clash", [clash.title])}
                  </span>
                )}
              </>
            }
          >
            <span className="flex items-center gap-3">
              <ShortcutKeys shortcut={shortcut} />
              <Button size="sm" variant="outline" onClick={openShortcutSettings}>
                {i18n.t("options.shortcuts.sidePanel.change")}
              </Button>
            </span>
          </ConfigItem>
        )
      })}
    </ConfigSection>
  )
}
