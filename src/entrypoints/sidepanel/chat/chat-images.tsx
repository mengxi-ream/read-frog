import type { ComposerImage } from "./use-composer-images"
import type { ChatImageData } from "@/utils/chat/types"
import { IconPhoto, IconPhotoOff, IconSettings, IconX } from "@tabler/icons-react"
import { useEffect, useRef, useState } from "react"
import { browser } from "#imports"
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/base-ui/attachment"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/base-ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { InputGroupButton } from "@/components/ui/base-ui/input-group"
import { Spinner } from "@/components/ui/base-ui/spinner"
import { readChatImages } from "@/utils/chat/image-store"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { buildProviderConfigRoute } from "@/utils/navigation"
import { getScreenshotToClipboardShortcut } from "@/utils/os"
import { cn } from "@/utils/styles/utils"
import { imageFilesOf } from "./use-composer-images"

const log = createLogger("sidepanel/chat/images")

const MENU_NOTE_CLASS_NAME = "px-1.5 py-1 text-xs text-muted-foreground"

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

function openProviderSettings(providerId: string) {
  const url = browser.runtime.getURL(`/options.html#${buildProviderConfigRoute(providerId)}`)
  void sendMessage("openPage", { url, active: true }).catch((error: unknown) => {
    log.warn("Could not open the provider's settings", { error })
  })
}

/**
 * The button images are attached with: a menu to choose them from files, which
 * says a screenshot can be pasted too. For a model that reads none, the menu
 * says so instead, and where to say the user's own model does.
 */
export function ImageAttachMenu({
  readsImages,
  settingsProviderId,
  onFiles,
}: {
  readsImages: boolean
  /** The user's own provider Chat is on, whose settings can say it reads images. */
  settingsProviderId: string | null
  onFiles: (files: File[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const shortcut = getScreenshotToClipboardShortcut()
  const label = i18n.t("sidePanel.chat.images.add")

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          const files = imageFilesOf(event.target.files ?? [])
          // The same files can be chosen again after they are taken off.
          event.target.value = ""
          if (files.length > 0) onFiles(files)
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<InputGroupButton size="icon-xs" aria-label={label} title={label} />}
        >
          <IconPhoto />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-64">
          {readsImages ? (
            <>
              <DropdownMenuItem onClick={() => input.current?.click()}>
                <IconPhoto />
                {i18n.t("sidePanel.chat.images.choose")}
              </DropdownMenuItem>
              <p className={MENU_NOTE_CLASS_NAME}>
                {shortcut
                  ? i18n.t("sidePanel.chat.images.pasteHintShortcut", [shortcut])
                  : i18n.t("sidePanel.chat.images.pasteHint")}
              </p>
            </>
          ) : (
            <>
              <p className={MENU_NOTE_CLASS_NAME}>
                <ImagesUnsupportedNote settingsProviderId={settingsProviderId} />
              </p>
              {settingsProviderId && (
                <DropdownMenuItem onClick={() => openProviderSettings(settingsProviderId)}>
                  <IconSettings />
                  {i18n.t("sidePanel.chat.images.openSettings")}
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** An image attached to the message being written: being prepared, ready, or not readable. */
export function ComposerImageChip({
  image,
  onRemove,
  className,
}: {
  image: ComposerImage
  onRemove: () => void
  className?: string
}) {
  const problem =
    image.state === "error"
      ? i18n.t(
          image.problem === "tooLarge"
            ? "sidePanel.chat.images.tooLarge"
            : "sidePanel.chat.images.unreadable",
        )
      : null
  return (
    <Attachment size="xs" state={image.state} className={className}>
      <AttachmentMedia variant={image.state === "done" ? "image" : "icon"}>
        {image.state === "done" ? (
          <img src={image.url} alt="" />
        ) : image.state === "processing" ? (
          <Spinner />
        ) : (
          <IconPhotoOff />
        )}
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle
          className="font-normal"
          title={
            image.state === "processing" ? i18n.t("sidePanel.chat.images.preparing") : image.name
          }
        >
          {image.name}
        </AttachmentTitle>
        {problem && <AttachmentDescription>{problem}</AttachmentDescription>}
      </AttachmentContent>
      <AttachmentActions>
        <AttachmentAction
          aria-label={i18n.t("sidePanel.chat.images.remove")}
          title={i18n.t("sidePanel.chat.images.remove")}
          onClick={onRemove}
        >
          <IconX />
        </AttachmentAction>
      </AttachmentActions>
    </Attachment>
  )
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
