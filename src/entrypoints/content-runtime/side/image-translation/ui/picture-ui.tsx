import type { ComponentProps } from "react"
import type { PictureController } from "../controller"
import { useLayoutEffect, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { useTheme } from "@/components/providers/theme-provider"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { applyTheme } from "@/utils/theme"
import { TranslationDialog } from "../../manga/ui/manga-dialog"
import { useOriginalShortcut } from "../../original"
import { KindMenu } from "./kind-menu"
import { PassageCard, PassageList, PassageSheet } from "./passages"
import { PickLayer } from "./pick-layer"
import { PictureBars } from "./picture-bars"
import { UpgradeDialog } from "./upgrade-dialog"
import { SurfaceContext, useSurface } from "./use-surface"

function LimitDialog(props: Pick<ComponentProps<typeof TranslationDialog>, "dialog" | "onClose">) {
  return <TranslationDialog {...props} feature="image_translation" container={useSurface()} />
}

/** All that picture translation draws, once the reader has wanted any of it. */
export function PictureUi({ controller }: { controller: PictureController }) {
  const { subscribe, getSnapshot } = controller
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const { theme } = useTheme()
  const { dialog, card, list, picking, surface } = snapshot
  const root = surface?.root ?? null
  useLayoutEffect(() => {
    if (root) applyTheme(root, theme)
  }, [root, theme])
  useOriginalShortcut(
    snapshot.pictures.some(({ bar }) => bar.type === "done"),
    controller.holdOriginals,
  )
  const overlays = (
    <>
      <PassageCard card={card} onClose={controller.closeCard} />
      {isPhoneOrTabletBrowser() ? (
        list && <PassageSheet controller={controller} list={list} />
      ) : (
        <PassageList list={list} onClose={controller.closeList} />
      )}
      <KindMenu controller={controller} snapshot={snapshot} />
      {picking && <PickLayer holder={surface?.holder ?? null} onClose={controller.endPicking} />}
      <UpgradeDialog
        dialog={dialog?.kind === "upgrade" ? dialog : null}
        onClose={controller.closeDialog}
        onUseStandard={() => controller.takeStandard()}
      />
      <LimitDialog
        dialog={dialog && dialog.kind !== "upgrade" ? dialog : null}
        onClose={controller.closeDialog}
      />
    </>
  )
  // There is none until any of it is wanted, nor after a reset.
  if (!root) return null
  return (
    <SurfaceContext value={root}>
      <PictureBars controller={controller} snapshot={snapshot} />
      {/* All of it goes there, not the popups alone: what keeps the focus in them stays with them. */}
      {createPortal(overlays, root)}
    </SurfaceContext>
  )
}
