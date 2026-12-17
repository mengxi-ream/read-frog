import { useEffect, useState } from "react"
import { browser } from "#imports"
import { layoutSidebarRight } from "@/components/icons/animated/defs"
import { Tooltip, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { getFeatureDescription, getFeatureTitle } from "@/utils/feature-text"
import { getBrowserShortcutParts, useSidePanelShortcuts } from "@/utils/side-panel-shortcuts"
import { TileButton, TileTooltipContent } from "./tile"

interface PanelApis {
  sidePanel?: { open?: (options: { windowId: number }) => Promise<void> }
  sidebarAction?: { open?: () => Promise<void> }
}

function getBrowserCommands() {
  return browser.commands.getAll()
}

function useCurrentWindowId() {
  const [windowId, setWindowId] = useState<number | null>(null)
  useEffect(() => {
    void browser.windows.getCurrent().then((window) => setWindowId(window.id ?? null))
  }, [])
  return windowId
}

/**
 * Opens the side panel. Chrome and Edge open their panel only while the click is being handled,
 * so its window is read when the tile mounts and nothing is awaited before `open`. Firefox counts
 * a click in the popup as the user's own, which its sidebar needs. The background learns the
 * panel opened from the panel's own `onOpened`, so its shortcut then closes it.
 */
function openSidePanel(windowId: number | null): Promise<void> | undefined {
  const apis = browser as typeof browser & PanelApis
  if (typeof apis.sidePanel?.open === "function") {
    return windowId === null ? undefined : apis.sidePanel.open({ windowId })
  }
  return apis.sidebarAction?.open?.()
}

export function SidePanelTile() {
  const windowId = useCurrentWindowId()
  const shortcuts = useSidePanelShortcuts(getBrowserCommands)

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <TileButton
            icon={layoutSidebarRight}
            label={getFeatureTitle("sidePanel")}
            onClick={() => {
              // The popup closes once the panel is open. Where it would not open (360's browsers
              // turn `open` down), the popup stays rather than seem to have done something.
              openSidePanel(windowId)?.then(
                () => window.close(),
                () => {},
              )
            }}
          />
        }
      />
      <TileTooltipContent keys={getBrowserShortcutParts(shortcuts?.panel)}>
        {getFeatureDescription("sidePanel")}
      </TileTooltipContent>
    </Tooltip>
  )
}
