import type { ReactNode } from "react"
import type { ActivePage } from "./use-active-page"
import type { ComposerImage } from "./use-composer-images"
import type { PageHighlight } from "@/utils/chat/types"
import { IconFileText, IconPhotoOff, IconPlus, IconQuote, IconX } from "@tabler/icons-react"
import { Icon } from "@/components/icon"
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/components/ui/base-ui/attachment"
import { Button } from "@/components/ui/base-ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import { Spinner } from "@/components/ui/base-ui/spinner"
import { i18n } from "@/utils/i18n"
import { ANNOTATION_ICON } from "@/utils/iconify/bundled-icons"
import { cn } from "@/utils/styles/utils"
import { highlightsLabel } from "./highlights-label"

// What goes with the message being written, as chips: 28px, 12px words, a 14px
// icon, the ✕ right after the words. One chip per kind, in at most two rows:
// what is read (the page, the selection) shares the first and is cut to fit;
// what is counted (the highlighted words, the images) has the second, and
// wraps rather than being cut.

const CHIP_CLASS_NAME =
  "h-7 max-w-fit min-w-0 flex-nowrap items-center gap-1.5 rounded-md bg-background text-sm has-data-[slot=attachment-content]:py-0 has-data-[slot=attachment-content]:pr-0.5 has-data-[slot=attachment-content]:pl-2"

/** A list a chip opens: 4px inside the scrolled list, so a focused ✕'s ring is not cut off. */
const LIST_CLASS_NAME = "flex max-h-64 flex-col overflow-y-auto p-1 leading-normal"

const LIST_ROW_CLASS_NAME = "flex items-center gap-2 rounded-md py-0.5 pl-2 hover:bg-muted"

function Chip({
  icon,
  label,
  title,
  state = "done",
  compact = false,
  counted = false,
  trigger,
  remove,
}: {
  icon: ReactNode
  label: ReactNode
  /** The whole of what the chip stands for, on hover. */
  title?: string
  /** `idle`: offered, not attached (dashed). */
  state?: "idle" | "processing" | "error" | "done"
  /** Only the icon and the ✕; `title` is its tooltip. */
  compact?: boolean
  /** A count ("6 words"): never cut; it wraps to the next line instead. */
  counted?: boolean
  /** What pressing the chip does, over the whole of it. */
  trigger?: ReactNode
  /** What its ✕ says and does. None, no ✕. */
  remove?: { label: string; onClick: () => void }
}) {
  // Hidden, or under a trigger that takes the pointer, the words can't show it.
  const titleOnChip = compact || trigger !== undefined
  return (
    <Attachment
      size="xs"
      state={state}
      className={cn(CHIP_CLASS_NAME, compact || counted ? "shrink-0" : "shrink")}
      title={titleOnChip ? title : undefined}
    >
      {trigger}
      <span className="flex shrink-0 items-center text-muted-foreground [&_svg]:size-3.5">
        {icon}
      </span>
      <AttachmentContent className={compact ? "hidden" : undefined}>
        <AttachmentTitle
          className={cn("leading-normal font-normal", state === "idle" && "text-muted-foreground")}
          title={titleOnChip ? undefined : title}
        >
          {label}
        </AttachmentTitle>
      </AttachmentContent>
      <AttachmentActions>
        {remove ? (
          <AttachmentAction aria-label={remove.label} title={remove.label} onClick={remove.onClick}>
            <IconX />
          </AttachmentAction>
        ) : (
          <span className="w-1" />
        )}
      </AttachmentActions>
    </Attachment>
  )
}

/** A count chip's words; where the chips have under 15rem, the number alone. */
function Counted({ count, label }: { count: number; label: string }) {
  return (
    <>
      <span className="hidden @[15rem]:inline">{label}</span>
      <span className="tabular-nums @[15rem]:hidden">{count}</span>
    </>
  )
}

/** The head of a list a chip opens: what it is, and how many. */
function ListHead({ count }: { count: number }) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 pt-2 pb-0.5 text-sm leading-normal text-muted-foreground">
      <span className="truncate">{i18n.t("sidePanel.chat.context.goesWithMessage")}</span>
      <span className="tabular-nums">{count}</span>
    </div>
  )
}

/**
 * The words annotated on the page that go with the message, as one chip.
 * Pressed, it lists them, each with the meaning the page showed under it, and
 * any one of them can be left out; its ✕ leaves them all out.
 */
function HighlightsChip({
  highlights,
  onDismiss,
  onLeaveOut,
}: {
  highlights: PageHighlight[]
  onDismiss: () => void
  onLeaveOut: (id: string) => void
}) {
  const count = highlights.length
  return (
    <Popover>
      <Chip
        icon={<Icon icon={ANNOTATION_ICON} />}
        label={
          <Counted
            count={count}
            label={i18n.t(
              count === 1 ? "sidePanel.chat.context.wordsOne" : "sidePanel.chat.context.wordsOther",
              [count],
            )}
          />
        }
        counted
        trigger={
          <AttachmentTrigger
            render={<PopoverTrigger />}
            aria-label={highlightsLabel(count)}
            title={highlights.map((highlight) => highlight.text).join(", ")}
          />
        }
        remove={{ label: i18n.t("sidePanel.chat.context.detachHighlights"), onClick: onDismiss }}
      />
      <PopoverContent side="top" align="start" sideOffset={6} className="w-72 gap-0 p-0">
        <ListHead count={count} />
        <ul className={LIST_CLASS_NAME}>
          {highlights.map((highlight) => (
            <li key={highlight.id} className={LIST_ROW_CLASS_NAME}>
              <span
                className="min-w-0 flex-1 truncate"
                title={highlight.sentence || highlight.text}
              >
                <span className="font-medium">{highlight.text}</span>
                {highlight.shown && (
                  <span className="text-muted-foreground"> · {highlight.shown}</span>
                )}
              </span>
              <Button
                variant="ghost-secondary"
                size="icon-xs"
                aria-label={i18n.t("sidePanel.chat.context.detachHighlight", [highlight.text])}
                title={i18n.t("sidePanel.chat.context.detachHighlight", [highlight.text])}
                onClick={() => onLeaveOut(highlight.id)}
              >
                <IconX />
              </Button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

/** An image attached as its 20px thumbnail, or as far as it got. */
function ImageThumb({ image }: { image: ComposerImage }) {
  if (image.state === "done") {
    return <img src={image.url} alt="" className="size-5 rounded-sm object-cover" />
  }
  if (image.state === "processing") return <Spinner aria-hidden />
  return <IconPhotoOff className="text-destructive" />
}

function imageProblem(image: ComposerImage): string | null {
  if (image.state !== "error") return null
  return i18n.t(
    image.problem === "tooLarge"
      ? "sidePanel.chat.images.tooLarge"
      : "sidePanel.chat.images.unreadable",
  )
}

/**
 * The images attached, as one chip: the first one's thumbnail and how many.
 * While one is being prepared it shows a spinner; when one cannot be read, a
 * red crossed-out photo. Pressed, it lists them, each with its name and what
 * went wrong, and any one can be taken off; its ✕ takes them all off.
 */
function ImagesChip({
  images,
  onRemove,
  onRemoveAll,
}: {
  images: ComposerImage[]
  onRemove: (id: string) => void
  onRemoveAll: () => void
}) {
  const count = images.length
  const label = i18n.t(
    count === 1 ? "sidePanel.chat.images.countOne" : "sidePanel.chat.images.countOther",
    [count],
  )
  const failed = images.find((image) => image.state === "error")
  const preparing = images.find((image) => image.state === "processing")
  const shown = failed ?? preparing ?? images[0]!
  return (
    <Popover>
      <Chip
        icon={<ImageThumb image={shown} />}
        label={<Counted count={count} label={label} />}
        state={failed ? "error" : preparing ? "processing" : "done"}
        counted
        trigger={
          <AttachmentTrigger
            render={<PopoverTrigger />}
            aria-label={label}
            title={images.map((image) => image.name).join(", ")}
          />
        }
        remove={{ label: i18n.t("sidePanel.chat.images.removeAll"), onClick: onRemoveAll }}
      />
      <PopoverContent side="top" align="start" sideOffset={6} className="w-72 gap-0 p-0">
        <ListHead count={count} />
        <ul className={LIST_CLASS_NAME}>
          {images.map((image) => {
            const problem = imageProblem(image)
            return (
              <li key={image.id} className={LIST_ROW_CLASS_NAME}>
                <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-3.5">
                  <ImageThumb image={image} />
                </span>
                <span
                  className="min-w-0 flex-1 truncate"
                  title={
                    image.state === "processing"
                      ? i18n.t("sidePanel.chat.images.preparing")
                      : image.name
                  }
                >
                  {image.name}
                  {problem && <span className="text-destructive"> · {problem}</span>}
                </span>
                <Button
                  variant="ghost-secondary"
                  size="icon-xs"
                  aria-label={i18n.t("sidePanel.chat.images.remove")}
                  title={i18n.t("sidePanel.chat.images.remove")}
                  onClick={() => onRemove(image.id)}
                >
                  <IconX />
                </Button>
              </li>
            )
          })}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

/** Everything that goes with the message, as chips; nothing, nothing. */
export function ComposerChips({
  page,
  pageAttached,
  onPageAttachedChange,
  selection,
  onDismissSelection,
  highlights,
  onDismissHighlights,
  onLeaveOutHighlight,
  images,
  onRemoveImage,
  onRemoveImages,
}: {
  page: ActivePage | null
  pageAttached: boolean
  onPageAttachedChange: (attached: boolean) => void
  selection: string
  onDismissSelection: () => void
  highlights: PageHighlight[]
  onDismissHighlights: () => void
  onLeaveOutHighlight: (id: string) => void
  images: ComposerImage[]
  onRemoveImage: (id: string) => void
  onRemoveImages: () => void
}) {
  const read = Boolean(page || selection)
  const counted = highlights.length > 0 || images.length > 0
  if (!read && !counted) return null
  // With a selection, the page it came from shows only its icon and ✕: the selection says more.
  const pageCompact = Boolean(selection) && pageAttached
  return (
    <div className="@container flex w-full min-w-0 flex-col gap-1.5">
      {read && (
        <div className="flex min-w-0 gap-1.5">
          {page &&
            (pageAttached ? (
              <Chip
                icon={<IconFileText />}
                label={page.title || page.url}
                title={page.url}
                compact={pageCompact}
                remove={{
                  label: i18n.t("sidePanel.chat.context.detachPage"),
                  onClick: () => onPageAttachedChange(false),
                }}
              />
            ) : (
              <Chip
                icon={<IconPlus />}
                label={i18n.t("sidePanel.chat.context.attachPage")}
                title={page.url}
                state="idle"
                trigger={
                  <AttachmentTrigger
                    aria-label={i18n.t("sidePanel.chat.context.attachPage")}
                    onClick={() => onPageAttachedChange(true)}
                  />
                }
              />
            ))}
          {selection && (
            <Chip
              icon={<IconQuote />}
              label={selection}
              title={selection}
              remove={{
                label: i18n.t("sidePanel.chat.context.detachSelection"),
                onClick: onDismissSelection,
              }}
            />
          )}
        </div>
      )}
      {counted && (
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {highlights.length > 0 && (
            <HighlightsChip
              highlights={highlights}
              onDismiss={onDismissHighlights}
              onLeaveOut={onLeaveOutHighlight}
            />
          )}
          {images.length > 0 && (
            <ImagesChip images={images} onRemove={onRemoveImage} onRemoveAll={onRemoveImages} />
          )}
        </div>
      )}
    </div>
  )
}
