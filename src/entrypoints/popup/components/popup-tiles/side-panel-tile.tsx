import { useAtomValue } from "jotai"
import { browser } from "#imports"
import { layoutSidebarRight } from "@/components/icons/animated/defs"
import { toastManager } from "@/components/ui/base-ui/toast"
import { Tooltip, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getSidePanelShortcuts } from "@/utils/constants/side-panel-shortcuts"
import { getFeatureDescription, getFeatureTitle } from "@/utils/feature-text"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { formatHotkeyParts } from "@/utils/os"
import { isShortcutEmpty } from "@/utils/shortcut"
import { popupHost } from "../../host"
import { TileButton, TileTooltipContent } from "./tile"

export interface PopupWindow {
  id: number | null
  type: string | undefined
  /** The tab the popup is for, whose page shows the panel where the browser has none. */
  tabId: number | null
}

interface ChromiumSidePanelApi {
  open?: (options: { windowId: number }) => Promise<void>
}

/**
 * Opens the side panel: Chrome's and Edge's own where they open it, which they do only while the
 * click is being handled, so the popup's window is read as the popup opens and nothing is awaited
 * before `open`. Not in an installed web app's window, where Chrome's panel shows nothing and
 * Brave's crashes the browser (the extensions button shows in its title bar too). Elsewhere, and
 * where the browser turns `open` down (360's browsers), the panel opens in the tab's page.
 * Resolves with whether either opened.
 */
async function openSidePanel(popupWindow: PopupWindow | null): Promise<boolean> {
  const { sidePanel } = browser as unknown as { sidePanel?: ChromiumSidePanelApi }
  const inBrowserWindow = popupWindow?.type === undefined || popupWindow.type === "normal"
  const browserPanel =
    typeof sidePanel?.open === "function" && typeof popupWindow?.id === "number" && inBrowserWindow
      ? sidePanel.open({ windowId: popupWindow.id }).then(
          () => true,
          () => false,
        )
      : undefined
  if (browserPanel && (await browserPanel)) return true
  if (typeof popupWindow?.tabId !== "number") return false
  return await sendMessage("openInPagePanel", { tabId: popupWindow.tabId }).catch(() => false)
}

export function SidePanelTile({ popupWindow }: { popupWindow: PopupWindow | null }) {
  const sidePanel = useAtomValue(configFieldsAtomMap.sidePanel)
  const shortcut = getSidePanelShortcuts(sidePanel).panel

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <TileButton
            icon={layoutSidebarRight}
            label={getFeatureTitle("sidePanel")}
            onClick={() => {
              // The popup closes once the panel is open. Where none opened, as on a page the
              // browser keeps extensions out of, it stays and says so.
              void openSidePanel(popupWindow).then((opened) => {
                if (opened) {
                  popupHost().close()
                  return
                }
                toastManager.add({
                  type: "info",
                  title: i18n.t("options.floatingButton.sidePanelCannotOpen"),
                })
              })
            }}
          />
        }
      />
      <TileTooltipContent keys={isShortcutEmpty(shortcut) ? [] : formatHotkeyParts(shortcut)}>
        {getFeatureDescription("sidePanel")}
      </TileTooltipContent>
    </Tooltip>
  )
}
