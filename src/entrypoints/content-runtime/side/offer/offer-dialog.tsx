import type { ReactNode } from "react"
import type { SampleName } from "./samples"
import { IconX } from "@tabler/icons-react"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/base-ui/dialog"
import { i18n } from "@/utils/i18n"
import { CENTERED_LEFT_OF_IN_PAGE_PANEL } from "@/utils/in-page-panel"
import { isFocusOurs } from "@/utils/shadow-root"
import { cn } from "@/utils/styles/utils"
import { TranslationSample } from "./samples"

export interface Offer {
  /** The picture over the words, before and after its translation. */
  sample?: SampleName
  title: string
  description: ReactNode
  buttons: ReactNode
  /** A small line under the buttons. */
  note?: ReactNode
}

function OfferBody({ sample, title, description, buttons, note }: Offer) {
  const [isSampleUnavailable, setIsSampleUnavailable] = useState(false)
  const hasSample = sample !== undefined && !isSampleUnavailable
  return (
    <>
      {hasSample && (
        // Too short a window has no room for it: the offer itself has to fit.
        <div className="bg-muted [@media(height<32rem)]:hidden">
          <TranslationSample
            key={sample}
            name={sample}
            onUnavailable={() => setIsSampleUnavailable(true)}
          />
        </div>
      )}
      <div className="flex flex-col gap-4 p-4">
        <DialogHeader
          // Clear of the close button, where no picture is under that.
          className={cn("gap-1.5", hasSample ? "[@media(height<32rem)]:pr-8" : "pr-8")}
        >
          <DialogTitle className="text-lg leading-snug">{title}</DialogTitle>
          <DialogDescription className="text-base leading-normal text-pretty">
            {description}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {buttons}
          {note && <p className="text-center text-xs text-muted-foreground">{note}</p>}
        </div>
      </div>
      <DialogClose
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={i18n.t("imageTranslation.close")}
            className={cn(
              "absolute top-2 right-2",
              hasSample &&
                "bg-background/85 shadow-sm ring-1 ring-black/5 backdrop-blur-sm hover:bg-background dark:hover:bg-background",
            )}
          />
        }
      >
        <IconX />
      </DialogClose>
    </>
  )
}

/** The dialog manga and picture translation say in what a plan has, and what has run out. */
export function OfferDialog({
  offer,
  onClose,
  container,
}: {
  /** Null while it is closed. */
  offer: Offer | null
  onClose: () => void
  container: HTMLElement
}) {
  // Keep drawing the last offer while it fades out.
  const [last, setLast] = useState(offer)
  if (offer !== null && offer !== last) setLast(offer)
  const shown = offer ?? last
  const popupRef = useRef<HTMLDivElement>(null)
  return (
    <Dialog
      open={offer !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        container={container}
        // Above a site's lightbox, whatever that has for a z-index.
        className="pointer-events-auto z-2147483647 max-w-[min(25rem,calc(100%-2rem))] gap-0 overflow-hidden p-0 sm:max-w-[25rem]"
        overlayClassName="pointer-events-auto z-2147483647"
        // Clear of the side panel in the page while it is open.
        style={{ left: CENTERED_LEFT_OF_IN_PAGE_PANEL }}
        forceRenderOverlay
        showCloseButton={false}
        ref={popupRef}
        // It opens by itself as the reader turns the pages, often with Space or Enter: with a
        // button focused, that key would open the pricing page.
        initialFocus={popupRef}
        finalFocus={() => isFocusOurs(container)}
      >
        {shown && <OfferBody {...shown} />}
      </DialogContent>
    </Dialog>
  )
}
