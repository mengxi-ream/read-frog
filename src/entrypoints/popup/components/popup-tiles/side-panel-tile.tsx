import { useAtomValue } from "jotai"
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

/**
 * Opens the side panel, or closes it if it is open, as the frog and the panel key do: through the
 * background, which keeps which windows have it open. Chrome and Edge open theirs only while the
 * click is being handled, so the popup's window is read as the popup opens and nothing is awaited
 * before the message. The window is left out where it is not a browser window, for the panel in the
 * page: in an installed web app's (the extensions button shows in its title bar too) Chrome's
 * panel shows nothing and Brave's crashes the browser, and a background the click woke doesn't
 * know the window's type yet. Resolves with whether it opened or closed.
 */
async function toggleSidePanel(popupWindow: PopupWindow | null): Promise<boolean> {
  if (typeof popupWindow?.tabId !== "number") return false
  const inBrowserWindow = popupWindow.type === undefined || popupWindow.type === "normal"
  const windowId = inBrowserWindow ? (popupWindow.id ?? undefined) : undefined
  return await sendMessage("toggleSidePanel", { tab: { id: popupWindow.tabId, windowId } }).then(
    (result) => result.ok,
    () => false,
  )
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
              // The popup closes once the panel has opened or closed. Where it did neither, as on a
              // page the browser keeps extensions out of, it stays and says so.
              void toggleSidePanel(popupWindow).then((toggled) => {
                if (toggled) {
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
