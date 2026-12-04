import { useMutation } from "@tanstack/react-query"
import { useAtom } from "jotai"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { useNavigate } from "react-router"
import { Button } from "@/components/ui/base-ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/base-ui/dialog"
import { i18n } from "@/utils/i18n"
import { orpc } from "@/utils/orpc/client"
import { GiftAlbum } from "./gift-album"
import { buildGiftAlbumCells, giftDialogOpenedThisLoadAtom } from "./gift-state"
import { useGiftStatus } from "./use-gift-status"

function Fact({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="col-span-2 grid grid-cols-subgrid text-[13px] leading-normal">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium text-foreground">
        {value}
        <small className="mt-0.5 block text-[13px] font-normal text-muted-foreground">{note}</small>
      </dd>
    </div>
  )
}

/**
 * Tells a yearly member, once, that they can gift friends a month of Pro. The server records it
 * the moment it opens, not when it closes, so no other browser or device shows it again.
 */
export function GiftDialog() {
  const { status } = useGiftStatus()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  // Lives above this component, so a remount (the locale boundary re-keys the app when the
  // UI language changes) does not open it again while the cached status still asks for it.
  const [openedThisLoad, setOpenedThisLoad] = useAtom(giftDialogOpenedThisLoadAtom)
  const popupRef = useRef<HTMLDivElement>(null)
  const markShown = useMutation(
    orpc.gift.markDialogShown.mutationOptions({ meta: { suppressToast: true } }),
  )

  const shouldOpen = status?.eligible === true && status.showDialog

  const openDialog = useEffectEvent(() => {
    if (openedThisLoad) {
      return
    }
    setOpenedThisLoad(true)
    setOpen(true)
    markShown.mutate({})
  })

  useEffect(() => {
    if (!shouldOpen) {
      return
    }
    // oxlint-disable-next-line react/set-state-in-effect -- opens the dialog once the status asks for it
    openDialog()
  }, [shouldOpen])

  if (status?.eligible !== true) {
    return null
  }

  const goToGiftPage = () => {
    setOpen(false)
    void navigate("/gift")
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="gap-0 overflow-hidden p-0 sm:max-w-[400px]"
        ref={popupRef}
        // It opens by itself, not from a key press: focus the dialog, so no button starts out ringed.
        initialFocus={popupRef}
        data-testid="gift-dialog"
      >
        <GiftAlbum cells={buildGiftAlbumCells(status.slots, status.invites)} size="sm" />
        <div className="px-5 pt-5 text-center">
          <DialogTitle className="text-base leading-snug">
            {i18n.t("options.gift.dialog.title")}
          </DialogTitle>
          <DialogDescription className="mt-1.5 text-sm text-muted-foreground">
            {i18n.t("options.gift.dialog.description", [status.slots])}
          </DialogDescription>
        </div>
        {/* One label column for both rows, as wide as the longer label: "Arkadaş" and
            "友だち" don't fit a fixed width. */}
        <dl className="mx-5 mt-4 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-3 rounded-[10px] bg-muted/65 px-4 py-3">
          <Fact
            label={i18n.t("options.gift.dialog.friendLabel")}
            value={i18n.t("options.gift.dialog.friendValue")}
            note={i18n.t("options.gift.dialog.friendNote")}
          />
          <Fact
            label={i18n.t("options.gift.dialog.youLabel")}
            value={i18n.t("options.gift.dialog.youValue")}
            note={i18n.t("options.gift.dialog.youNote")}
          />
        </dl>
        <div className="grid grid-cols-2 gap-2 p-5">
          <Button variant="outline" onClick={() => setOpen(false)}>
            {i18n.t("options.gift.dialog.later")}
          </Button>
          <Button onClick={goToGiftPage}>{i18n.t("options.gift.dialog.go")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
