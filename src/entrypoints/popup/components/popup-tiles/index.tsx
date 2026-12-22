import type { ReactNode } from "react"
import type { PopupWindow } from "./side-panel-tile"
import { useAtomValue } from "jotai"
import { useEffect, useState } from "react"
import { useFeatureOn } from "@/hooks/use-feature-on"
import { configAtom } from "@/utils/atoms/config"
import { isBetaFeatureOn } from "@/utils/beta-features"
import { useDifficultWordsAccess } from "@/utils/difficult-words/tab-state"
import { isSidePanelEnabled } from "@/utils/side-panel"
import { popupHost } from "../../host"
import {
  DifficultWordsTile,
  isDifficultWordsTileShown,
  useDifficultWordsScan,
} from "./difficult-words-tile"
import { FileTranslationTile } from "./file-translation-tile"
import { MangaTile, useMangaTab } from "./manga-tile"
import { SidePanelTile } from "./side-panel-tile"
import { TranslationSettingsTile } from "./translation-settings-tile"

/**
 * The popup's window and tab, read as the popup opens, for the Side panel tile, which opens the
 * panel before anything is awaited.
 */
function usePopupWindow(): PopupWindow | null {
  const [popupWindow, setPopupWindow] = useState<PopupWindow | null>(null)
  useEffect(() => {
    const host = popupHost()
    void Promise.all([host.readWindow(), host.readTab()]).then(([window, tab]) =>
      setPopupWindow({ id: window.id, type: window.type, tabId: tab?.id ?? null }),
    )
  }, [])
  return popupWindow
}

/**
 * One row of tiles under the translate button, as many columns as tiles: manga translation on a
 * manga site whose floating button is off, difficult words, File Translation, the side panel and
 * the translation settings. Simple mode takes difficult words, File Translation and the side
 * panel away with their features; the settings stay.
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
  const mangaTab = useMangaTab(isBetaFeatureOn(config, "manga"))

  const tiles: Array<{ id: string; node: ReactNode }> = []
  // On a manga site's reading page whose floating button is off: the manga button is with it.
  if (mangaTab.state.available && !mangaTab.state.inPage) {
    tiles.push({ id: "manga", node: <MangaTile tab={mangaTab} /> })
  }
  if (difficultWordsOn && isDifficultWordsTileShown(access.data, scan.state)) {
    tiles.push({
      id: "difficultWords",
      node: <DifficultWordsTile access={access.data} scan={scan} />,
    })
  }
  if (fileTranslationOn) {
    tiles.push({ id: "fileTranslation", node: <FileTranslationTile /> })
  }
  if (isSidePanelEnabled(config)) {
    tiles.push({ id: "sidePanel", node: <SidePanelTile popupWindow={popupWindow} /> })
  }
  tiles.push({ id: "translationSettings", node: <TranslationSettingsTile /> })

  return (
    <div
      className="grid gap-2"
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
