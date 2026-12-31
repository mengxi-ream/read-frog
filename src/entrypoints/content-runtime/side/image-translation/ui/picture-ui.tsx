import type { PictureController } from "../controller"
import { useSyncExternalStore } from "react"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { TranslationDialog } from "../../manga/ui/manga-dialog"
import { KindMenu } from "./kind-menu"
import { PassageCard, PassageSheet } from "./passages"
import { PickLayer } from "./pick-layer"
import { PictureBars } from "./picture-bars"
import { UpgradeDialog } from "./upgrade-dialog"

/** All that picture translation draws, once the reader has wanted any of it. */
export function PictureUi({ controller }: { controller: PictureController }) {
  const { subscribe, getSnapshot } = controller
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const { dialog, card, list, picking } = snapshot
  return (
    <>
      <PictureBars controller={controller} snapshot={snapshot} />
      <PassageCard card={card} onClose={controller.closeCard} />
      {list && isPhoneOrTabletBrowser() && <PassageSheet controller={controller} list={list} />}
      <KindMenu controller={controller} snapshot={snapshot} />
      {picking && <PickLayer onClose={controller.endPicking} />}
      <UpgradeDialog
        dialog={dialog?.kind === "upgrade" ? dialog : null}
        onClose={controller.closeDialog}
        onUseStandard={() => controller.takeStandard()}
      />
      <TranslationDialog
        dialog={dialog && dialog.kind !== "upgrade" ? dialog : null}
        onClose={controller.closeDialog}
        feature="image_translation"
      />
    </>
  )
}
