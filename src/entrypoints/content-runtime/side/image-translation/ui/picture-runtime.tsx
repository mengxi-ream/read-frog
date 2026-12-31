import { useAtomValue } from "jotai"
import { lazy, Suspense, useEffect, useSyncExternalStore } from "react"
import { configAtom } from "@/utils/atoms/config"
import { setPictureActions } from "@/utils/content-runtime/pictures"
import { onMessage } from "@/utils/message"
import { enablePageTranslationAtom } from "../../atoms"
import { useMangaSwitch } from "../../manga/ui/use-manga"
import { getPictureGate } from "../gate"

const PictureUi = lazy(() =>
  import("./picture-ui").then((module) => ({ default: module.PictureUi })),
)

/**
 * Picture translation in the side UI, on every page: hands the gate what it goes by, and draws
 * nothing before the reader wants it.
 */
export function PictureRuntime() {
  const config = useAtomValue(configAtom)
  const { enabled: pageTranslated } = useAtomValue(enablePageTranslationAtom)
  const mangaOn = useMangaSwitch("enabled")
  const gate = getPictureGate()

  useEffect(() => {
    gate.update({ config, pageTranslated, mangaOn })
  }, [gate, config, pageTranslated, mangaOn])

  useEffect(() => {
    const removeMenuListener = onMessage("translatePictureFromContextMenu", ({ data }) =>
      gate.translateFromContextMenu(data.kind, data.address, data.inFrame),
    )
    const removePickListener = onMessage("startPicturePicking", () => gate.startPicking("popup"))
    setPictureActions({
      hotkeyPictureAt: gate.hotkeyPictureAt,
      prepareHotkey: gate.prepareHotkey,
      toggleByHotkey: gate.toggleByHotkey,
      openPictureMenuAt: gate.openMenuAt,
    })
    return () => {
      removeMenuListener()
      removePickListener()
      setPictureActions(null)
      gate.dispose()
    }
  }, [gate])

  const controller = useSyncExternalStore(gate.subscribe, gate.getController, gate.getController)
  if (!controller) return null
  return (
    <Suspense>
      <PictureUi controller={controller} />
    </Suspense>
  )
}
