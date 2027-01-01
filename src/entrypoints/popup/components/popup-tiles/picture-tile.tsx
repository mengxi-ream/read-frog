import { useMutation } from "@tanstack/react-query"
import { photo } from "@/components/icons/animated/defs"
import { toastManager } from "@/components/ui/base-ui/toast"
import { i18n } from "@/utils/i18n"
import { popupHost } from "../../host"
import { TileButton } from "./tile"

/**
 * Picks a picture on the page to translate, as the Toolkit's tool does. On a phone only: there no
 * pointer brings the buttons out on a picture.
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
    // The page never answered: Read Frog isn't running in it.
    onError: () => {
      toastManager.add({
        type: "error",
        title: i18n.t("difficultWords.unavailableHere"),
        description: i18n.t("difficultWords.unavailableHereHint"),
      })
    },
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
