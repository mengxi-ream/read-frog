import type { ReactNode } from "react"
import type { PopupWindow } from "./side-panel-tile"
import { useAtomValue } from "jotai"
import { useEffect, useState } from "react"
import { useFeatureOn } from "@/hooks/use-feature-on"
import { configAtom } from "@/utils/atoms/config"
import { lastMangaAccessAtom } from "@/utils/atoms/manga-access"
import { useDifficultWordsSignedIn } from "@/utils/difficult-words/tab-state"
import { isPhoneOrTabletBrowser, isSidePanelEnabled } from "@/utils/side-panel"
import { cn } from "@/utils/styles/utils"
import { isMangaPageAtom, mangaTabAtom } from "../../atoms/manga"
import { popupHost } from "../../host"
import { DifficultWordsTile, useDifficultWordsScan } from "./difficult-words-tile"
import { FileTranslationTile } from "./file-translation-tile"
import { MangaTile } from "./manga-tile"
import { PictureTile } from "./picture-tile"
import { SidePanelTile } from "./side-panel-tile"
import { TranslationSettingsTile } from "./translation-settings-tile"

/**
 * The popup's window and tab, read as the popup opens, for the Side panel tile, which asks for the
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
 * The columns, by the number of tiles. A phone with no room for 62px a tile gets two rows: the
 * longest word of a name takes 61px (Russian "Настройки"), and would be cut off.
 */
const COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4 touch:@max-[272px]:grid-cols-2",
  5: "grid-cols-5 touch:@max-[342px]:grid-cols-3",
}

/**
 * The row of tiles under the translate button: difficult words, or manga translation in its place
 * on a page that looks like a chapter, picture translation on a phone, File Translation, the side
 * panel and the translation settings. Simple mode takes each away with its feature; the settings
 * stay.
 */
export function PopupTiles() {
  const config = useAtomValue(configAtom)
  const isMangaPage = useAtomValue(isMangaPageAtom)
  const difficultWordsOn = useFeatureOn("difficultWords") && !isMangaPage
  const fileTranslationOn = useFeatureOn("fileTranslation")
  const pictureFeatureOn = useFeatureOn("imageTranslation")
  const mangaAllowed = useAtomValue(lastMangaAccessAtom)
  const { enabled: isMangaTranslated } = useAtomValue(mangaTabAtom)
  const { data: signedIn } = useDifficultWordsSignedIn(difficultWordsOn)
  const scan = useDifficultWordsScan(difficultWordsOn)
  const popupWindow = usePopupWindow()

  const tiles: Array<{ id: string; node: ReactNode }> = []
  if (isMangaPage) {
    tiles.push({ id: "manga", node: <MangaTile /> })
  }
  if (difficultWordsOn) {
    tiles.push({
      id: "difficultWords",
      node: <DifficultWordsTile signedIn={signedIn} scan={scan} />,
    })
  }
  if (isPhoneOrTabletBrowser() && mangaAllowed && pictureFeatureOn && !isMangaTranslated) {
    tiles.push({ id: "picture", node: <PictureTile /> })
  }
  if (fileTranslationOn) {
    tiles.push({ id: "fileTranslation", node: <FileTranslationTile /> })
  }
  if (isSidePanelEnabled(config)) {
    tiles.push({ id: "sidePanel", node: <SidePanelTile popupWindow={popupWindow} /> })
  }
  tiles.push({ id: "translationSettings", node: <TranslationSettingsTile /> })

  return (
    <div className="@container">
      <div className={cn("grid gap-x-2 gap-y-3", COLUMNS[tiles.length])}>
        {tiles.map((tile) => (
          <div key={tile.id} className="flex min-w-0">
            {tile.node}
          </div>
        ))}
      </div>
    </div>
  )
}
