import { useAtomValue } from "jotai"
import { useEffect } from "react"
import { configAtom } from "@/utils/atoms/config"
import { onMessage } from "@/utils/message"
import { getMangaController } from "../controller"
import { MangaDialog } from "./manga-dialog"
import { MangaPageBars } from "./page-bars"

/**
 * Manga translation in the side UI: hands the config to the controller, answers the popup's
 * tile and menu, and draws the page bars and dialogs. The button lives in the floating button's column
 * (./manga-button.tsx); the corner toasts render in the selection UI, as the side UI's others do.
 */
export function MangaRuntime() {
  const config = useAtomValue(configAtom)
  const controller = getMangaController()

  useEffect(() => {
    controller.setConfig(config)
  }, [config, controller])

  useEffect(() => {
    const removeStateListener = onMessage("getMangaTabState", () => controller.tabState())
    const removeEnableListener = onMessage("setMangaEnabled", ({ data }) =>
      controller.setEnabledFromPopup(data.enabled),
    )
    const removeUndoListener = onMessage("undoMangaAdaptation", () =>
      controller.undoAdaptationFromPopup(),
    )
    return () => {
      removeStateListener()
      removeEnableListener()
      removeUndoListener()
    }
  }, [controller])

  return (
    <>
      <MangaPageBars />
      <MangaDialog />
    </>
  )
}
