import type { ChatImageData } from "@/utils/chat/types"
import { IconPhoto, IconPhotoOff } from "@tabler/icons-react"
import { useEffect, useState } from "react"
import { browser } from "#imports"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/base-ui/dialog"
import { readChatImages } from "@/utils/chat/image-store"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { buildProviderConfigRoute } from "@/utils/navigation"
import { cn } from "@/utils/styles/utils"

const log = createLogger("sidepanel/chat/images")

/** Why the model the user chose takes no images, and where to change that. */
export function ImagesUnsupportedNote({
  settingsProviderId,
}: {
  settingsProviderId: string | null
}) {
  return (
    <>
      {i18n.t("sidePanel.chat.images.unsupported")}
      {settingsProviderId &&
        ` ${i18n.t("sidePanel.chat.images.unsupportedOwn", [
          i18n.t("options.apiProviders.form.chatImages.title"),
        ])}`}
    </>
  )
}

/** Opens the options page at the settings of the user's own provider. */
export function openProviderSettings(providerId: string) {
  const url = browser.runtime.getURL(`/options.html#${buildProviderConfigRoute(providerId)}`)
  void sendMessage("openPage", { url, active: true }).catch((error: unknown) => {
    log.warn("Could not open the provider's settings", { error })
  })
}

/** Over the conversation while files are dragged over it. */
export function ImageDropOverlay({
  readsImages,
  settingsProviderId,
}: {
  readsImages: boolean
  settingsProviderId: string | null
}) {
  return (
    <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-primary/40 bg-background/90 p-6 text-center text-sm text-muted-foreground">
      {readsImages ? (
        <span className="flex items-center gap-2 text-foreground">
          <IconPhoto className="size-5" />
          {i18n.t("sidePanel.chat.images.dropHere")}
        </span>
      ) : (
        <span>
          <ImagesUnsupportedNote settingsProviderId={settingsProviderId} />
        </span>
      )}
    </div>
  )
}

/**
 * An image as it is kept in this browser, by an object URL for as long as it
 * is shown: undefined while it is read, null when it is no longer kept.
 */
function useKeptImageUrl(id: string): string | null | undefined {
  const [kept, setKept] = useState<{ id: string; url: string | null }>()
  useEffect(() => {
    let url: string | null = null
    let gone = false
    void readChatImages([id]).then(
      (images) => {
        const image = images.get(id)
        if (gone) return
        url = image ? URL.createObjectURL(new Blob([image.data], { type: image.mediaType })) : null
        setKept({ id, url })
      },
      (error: unknown) => {
        log.warn("Could not read an image of the conversation", { error })
        if (!gone) setKept({ id, url: null })
      },
    )
    return () => {
      gone = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [id])
  return kept?.id === id ? kept.url : undefined
}

/** How high an image of a message is shown, in pixels: its width follows. */
const THUMBNAIL_HEIGHT = 80

function MessageImage({ image }: { image: ChatImageData }) {
  const url = useKeptImageUrl(image.id)
  const [open, setOpen] = useState(false)
  const width = Math.min(
    THUMBNAIL_HEIGHT * 2,
    Math.max(THUMBNAIL_HEIGHT / 2, Math.round((THUMBNAIL_HEIGHT * image.width) / image.height)),
  )
  const box = "shrink-0 overflow-hidden rounded-lg border bg-muted"

  if (url === null) {
    const missing = i18n.t("sidePanel.chat.images.missing")
    return (
      <div
        role="img"
        aria-label={missing}
        title={missing}
        className={cn(box, "flex items-center justify-center text-muted-foreground")}
        style={{ width: THUMBNAIL_HEIGHT, height: THUMBNAIL_HEIGHT }}
      >
        <IconPhotoOff className="size-5" />
      </div>
    )
  }

  const view = i18n.t("sidePanel.chat.images.view")
  return (
    <>
      <button
        type="button"
        aria-label={view}
        title={view}
        disabled={url === undefined}
        className={cn(box, "cursor-zoom-in focus-visible:ring-2 focus-visible:ring-ring/50")}
        style={{ width, height: THUMBNAIL_HEIGHT }}
        onClick={() => setOpen(true)}
      >
        {url && <img src={url} alt="" className="size-full object-cover" />}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[calc(100%-1rem)] p-2 sm:max-w-[calc(100%-1rem)]">
          <DialogTitle className="sr-only">{view}</DialogTitle>
          {url && (
            <img src={url} alt="" className="max-h-[85vh] w-full rounded-lg object-contain" />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

/** The images a message was sent with, above it. */
export function MessageImages({ images }: { images: readonly ChatImageData[] }) {
  if (images.length === 0) return null
  return (
    <div className="flex max-w-[80%] flex-wrap justify-end gap-1.5 self-end">
      {images.map((image) => (
        <MessageImage key={image.id} image={image} />
      ))}
    </div>
  )
}
