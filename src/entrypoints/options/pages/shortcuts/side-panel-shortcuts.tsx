import type { To } from "react-router"
import type { Config } from "@/types/config/config"
import type { SidePanelCommandId } from "@/utils/constants/side-panel-commands"
import type { BrowserShortcut, SidePanelShortcuts } from "@/utils/side-panel-shortcuts"
import { useAtomValue } from "jotai"
import { createContext, use } from "react"
import { browser } from "#imports"
import { Button } from "@/components/ui/base-ui/button"
import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import { configAtom } from "@/utils/atoms/config"
import { getBetaFeatureById } from "@/utils/beta-features"
import { i18n } from "@/utils/i18n"
import { hasSidePanel, isSidePanelEnabled } from "@/utils/side-panel"
import { getBrowserShortcutParts } from "@/utils/side-panel-shortcuts"
import { buildSectionLink } from "../../command-palette/section-scroll"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { buildTurnOnLink } from "../advanced/simple-mode/links"
import { useIsDifficultWordsOpen } from "../difficult-words/access"
import {
  findShortcutOwner,
  getShortcutBindings,
  SIDE_PANEL_SHORTCUT_IDS,
} from "./shortcut-bindings"
import { ShortcutTitle } from "./shortcut-title"

const SIDE_PANEL_BETA_SECTION_ID = getBetaFeatureById("sidePanel")!.sectionId

/** The side panel commands' keys, read in one place for the whole Shortcuts page. */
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
  const parts = getBrowserShortcutParts(shortcut)
  if (parts.length > 0) {
    return (
      <KbdGroup>
        {parts.map((part) => (
          <Kbd key={part}>{part}</Kbd>
        ))}
      </KbdGroup>
    )
  }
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

/**
 * Where a row's "Turn on" goes while its key does nothing. Chrome and Edge turn their panel off
 * with the side panel beta (`syncSidePanelEnabled`); Firefox's sidebar stays, and its keys with
 * it. Without the Translation Hub the panel has no Translate, and that key opens it on Chat.
 */
function getTurnOnLink(config: Config, command: SidePanelCommandId): To | undefined {
  if (!isSidePanelEnabled(config) && import.meta.env.BROWSER !== "firefox") {
    return buildSectionLink("/preference", SIDE_PANEL_BETA_SECTION_ID)
  }
  return command === "translate" ? buildTurnOnLink(config, "translationHub") : undefined
}

/**
 * The browser's keys for the side panel, shown here and changed in the browser's settings.
 * Shown whatever the beta says: the browser has the keys either way, and takes them before
 * the page, so the other rows' clash check names these.
 */
export function SidePanelShortcutRows() {
  const config = useAtomValue(configAtom)
  const shortcuts = useSidePanelShortcutsContext()
  const bindings = getShortcutBindings(config, {
    difficultWords: useIsDifficultWordsOpen(),
    sidePanel: shortcuts,
  })
  if (!hasSidePanel()) return null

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
            title={
              <ShortcutTitle
                title={i18n.t(row.title)}
                turnOn={getTurnOnLink(config, row.command)}
              />
            }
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
