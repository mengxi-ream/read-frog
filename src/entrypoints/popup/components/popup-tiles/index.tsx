import type { ReactNode } from "react"
import { useAtomValue } from "jotai"
import { useEffect, useState } from "react"
import { browser } from "#imports"
import { useFeatureOn } from "@/hooks/use-feature-on"
import { configAtom } from "@/utils/atoms/config"
import { useDifficultWordsAccess } from "@/utils/difficult-words/tab-state"
import { isSidePanelEnabled } from "@/utils/side-panel"
import {
  DifficultWordsTile,
  isDifficultWordsTileShown,
  useDifficultWordsScan,
} from "./difficult-words-tile"
import { FileTranslationTile } from "./file-translation-tile"
import { SidePanelTile } from "./side-panel-tile"
import { TranslationSettingsTile } from "./translation-settings-tile"

interface PopupWindow {
  id: number | null
  type: string | undefined
}

/**
 * The popup's window, read as it opens: the Side panel tile opens the panel for it, and only in a
 * normal browser window. Chrome and Brave show the extensions button in an installed web app's
 * title bar too, and there Chrome's panel shows nothing and Brave's crashes the browser.
 */
function usePopupWindow(): PopupWindow | null {
  const [popupWindow, setPopupWindow] = useState<PopupWindow | null>(null)
  useEffect(() => {
    void browser.windows
      .getCurrent()
      .then((window) => setPopupWindow({ id: window.id ?? null, type: window.type }))
  }, [])
  return popupWindow
}

/**
 * One row of tiles under the translate button, as many columns as tiles: difficult words, File
 * Translation, the side panel and the translation settings. Simple mode takes the first three
 * away with their features; the settings stay.
 */
export function PopupTiles() {
  const config = useAtomValue(configAtom)
  const difficultWordsOn = useFeatureOn("difficultWords")
  const fileTranslationOn = useFeatureOn("fileTranslation")
  // The cached verdict, as the pages get: the popup opens often, and a change of account
  // clears the cache.
  const access = useDifficultWordsAccess(difficultWordsOn)
  const scan = useDifficultWordsScan(difficultWordsOn)
  const popupWindow = usePopupWindow()
  const inBrowserWindow = popupWindow?.type === undefined || popupWindow.type === "normal"

  const tiles: Array<{ id: string; node: ReactNode }> = []
  if (difficultWordsOn && isDifficultWordsTileShown(access.data, scan.state)) {
    tiles.push({
      id: "difficultWords",
      node: <DifficultWordsTile access={access.data} scan={scan} />,
    })
  }
  if (fileTranslationOn) {
    tiles.push({ id: "fileTranslation", node: <FileTranslationTile /> })
  }
  if (isSidePanelEnabled(config) && inBrowserWindow) {
    tiles.push({ id: "sidePanel", node: <SidePanelTile windowId={popupWindow?.id ?? null} /> })
  }
  tiles.push({ id: "translationSettings", node: <TranslationSettingsTile /> })

  return (
    <div
      className="grid gap-1.5"
      style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}
    >
      {tiles.map((tile) => (
        <div key={tile.id} className="flex min-w-0">
          {tile.node}
        </div>
      ))}
    </div>
  )
}
