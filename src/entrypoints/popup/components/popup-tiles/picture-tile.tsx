import { useMutation } from "@tanstack/react-query"
import { photo } from "@/components/icons/animated/defs"
import { i18n } from "@/utils/i18n"
import { popupHost } from "../../host"
import { TileButton } from "./tile"

/**
 * Picks a picture on the page to translate. On a phone only: there no pointer brings the buttons
 * out on a picture, and nothing else in reach does it.
 */
export function PictureTile() {
  const pick = useMutation({
    mutationFn: async () => {
      const tab = await popupHost().readTab()
      if (!tab) throw new Error("The popup has no tab")
      await popupHost().startPicturePicking(tab.id)
    },
    // The rest is on the page.
    onSuccess: () => popupHost().close({ returnFocus: false }),
    meta: { suppressToast: true },
  })
  return (
    <TileButton
      icon={photo}
      label={i18n.t("options.floatingButton.toolkit.tools.imageTranslation")}
      onClick={() => {
        if (!pick.isPending) pick.mutate()
      }}
    />
  )
}
