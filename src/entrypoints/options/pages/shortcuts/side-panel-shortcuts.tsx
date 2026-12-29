import type { To } from "react-router"
import type { Config } from "@/types/config/config"
import type { SidePanelShortcutId } from "@/utils/constants/side-panel-shortcuts"
import { useAtom, useAtomValue } from "jotai"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { getSidePanelShortcuts } from "@/utils/constants/side-panel-shortcuts"
import { i18n } from "@/utils/i18n"
import { hasSidePanel } from "@/utils/side-panel"
import { ConfigSection } from "../../components/config-section"
import { buildTurnOnLink } from "../advanced/simple-mode/links"
import { SIDE_PANEL_SHORTCUT_IDS } from "./shortcut-bindings"
import { ShortcutConfigItem } from "./shortcut-config-item"

const ROWS = [
  {
    id: "panel",
    field: "shortcut",
    title: "options.shortcuts.sidePanel.panel.title",
    description: "options.shortcuts.sidePanel.panel.description",
  },
  {
    id: "translate",
    field: "translateShortcut",
    title: "options.shortcuts.sidePanel.translate.title",
    description: "options.shortcuts.sidePanel.translate.description",
  },
] as const satisfies ReadonlyArray<{
  id: SidePanelShortcutId
  field: "shortcut" | "translateShortcut"
  title: string
  description: string
}>

/** Without the Translation Hub the panel has no Translate, and that key opens it on Chat. */
function getTurnOnLink(config: Config, id: SidePanelShortcutId): To | undefined {
  return id === "translate" ? buildTurnOnLink(config, "translationHub") : undefined
}

/** The side panel's keys, which open it on a page and close it from the page or the panel. */
export function SidePanelShortcutRows() {
  const config = useAtomValue(configAtom)
  const [sidePanel, setSidePanel] = useAtom(configFieldsAtomMap.sidePanel)
  if (!hasSidePanel()) return null
  const shortcuts = getSidePanelShortcuts(sidePanel)

  return (
    <ConfigSection id="side-panel-shortcuts" title={i18n.t("options.shortcuts.sidePanel.title")}>
      {ROWS.map((row) => (
        <ShortcutConfigItem
          key={row.id}
          id={SIDE_PANEL_SHORTCUT_IDS[row.id]}
          title={i18n.t(row.title)}
          description={i18n.t(row.description)}
          feature="sidePanel"
          turnOn={getTurnOnLink(config, row.id)}
          shortcut={shortcuts[row.id]}
          onChange={(shortcut) => {
            void setSidePanel({ [row.field]: shortcut })
          }}
        />
      ))}
    </ConfigSection>
  )
}
