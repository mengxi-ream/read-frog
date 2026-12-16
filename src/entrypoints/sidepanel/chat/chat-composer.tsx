import type { ActivePage } from "./use-active-page"
import type { ChatImageInput, ComposerImages } from "./use-composer-images"
import type { PageHighlight } from "@/utils/chat/types"
import {
  IconArrowUp,
  IconFileText,
  IconPlayerStopFilled,
  IconPlus,
  IconQuote,
  IconWorld,
  IconWorldOff,
  IconX,
} from "@tabler/icons-react"
import { useAtom } from "jotai"
import { useState } from "react"
import { Icon } from "@/components/icon"
import ProviderSelector from "@/components/llm-providers/provider-selector"
import { useFeatureProvider } from "@/components/llm-providers/use-feature-providers"
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/components/ui/base-ui/attachment"
import { Button } from "@/components/ui/base-ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/base-ui/input-group"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { ANNOTATION_ICON } from "@/utils/iconify/bundled-icons"
import { ComposerImageChip, ImageAttachMenu, ImagesUnsupportedNote } from "./chat-images"
import { highlightsLabel } from "./highlights-label"
import { imagesSendable, pastedImageFiles } from "./use-composer-images"

const CHIP_CLASS_NAME = "min-w-0 max-w-full shrink"

const NOTE_CLASS_NAME = "w-full text-xs"

function ChatModelSelect() {
  const { providers, providerId, setProviderId } = useFeatureProvider("chat")
  return (
    <ProviderSelector
      providers={providers}
      value={providerId}
      onChange={setProviderId}
      placeholder={i18n.t("sidePanel.chat.model")}
      triggerSize="sm"
      className="max-w-[60%] min-w-0 border-transparent bg-transparent shadow-none dark:bg-transparent"
      selectContentProps={{ align: "start" }}
    />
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
  const label = highlightsLabel(highlights.length)
  return (
    <Popover>
      <Attachment size="xs" className={CHIP_CLASS_NAME}>
        <AttachmentTrigger
          render={<PopoverTrigger />}
          aria-label={label}
          title={highlights.map((highlight) => highlight.text).join(", ")}
        />
        <AttachmentMedia>
          <Icon icon={ANNOTATION_ICON} />
        </AttachmentMedia>
        <AttachmentContent>
          <AttachmentTitle className="font-normal">{label}</AttachmentTitle>
        </AttachmentContent>
        <AttachmentActions>
          <AttachmentAction
            aria-label={i18n.t("sidePanel.chat.context.detachHighlights")}
            title={i18n.t("sidePanel.chat.context.detachHighlights")}
            onClick={onDismiss}
          >
            <IconX />
          </AttachmentAction>
        </AttachmentActions>
      </Attachment>
      <PopoverContent side="top" align="start" sideOffset={6} className="w-72 gap-0 p-1.5">
        <div className="flex items-center justify-between gap-2 px-1.5 pt-0.5 pb-1.5 text-xs text-muted-foreground">
          <span className="truncate">{i18n.t("sidePanel.chat.context.highlightsTitle")}</span>
          <span className="tabular-nums">{highlights.length}</span>
        </div>
        <ul className="flex max-h-64 flex-col overflow-y-auto">
          {highlights.map((highlight) => (
            <li
              key={highlight.id}
              className="flex items-center gap-2 rounded-md py-0.5 pl-1.5 hover:bg-muted"
            >
              <span className="min-w-0 flex-1 truncate" title={highlight.sentence}>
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

/**
 * Whether Chat may reach the web, kept with Chat's model in the config. The
 * web tools read it each time they are called: turned off, they reach nothing
 * and tell the model so.
 */
function WebAccessToggle() {
  const [chat, setChat] = useAtom(configFieldsAtomMap.chat)
  const on = chat.webAccess
  return (
    <InputGroupButton
      size="icon-xs"
      variant="ghost"
      aria-pressed={on}
      aria-label={i18n.t("sidePanel.chat.webAccess.label")}
      title={
        on
          ? i18n.t("sidePanel.chat.webAccess.turnedOn")
          : i18n.t("sidePanel.chat.webAccess.turnedOff")
      }
      className={on ? "text-foreground" : "text-muted-foreground"}
      onClick={() => void setChat({ webAccess: !on })}
    >
      {on ? <IconWorld /> : <IconWorldOff />}
    </InputGroupButton>
  )
}

/**
 * Where a message is written, with what goes along with it: the page beside
 * the panel, the text selected on it, the words annotated on it and the images
 * the user attached. Each shows as a chip the user can take off before
 * sending, so nothing is sent unseen.
 */
export function ChatComposer({
  busy,
  onSend,
  onStop,
  page,
  pageAttached,
  onPageAttachedChange,
  selection,
  onDismissSelection,
  highlights,
  onDismissHighlights,
  onLeaveOutHighlight,
  images,
  imageInput,
  onImages,
  imagesRefused,
  onDismissImagesRefused,
}: {
  /** An answer is being written: the button stops it. */
  busy: boolean
  onSend: (text: string) => void
  onStop: () => void
  page: ActivePage | null
  pageAttached: boolean
  onPageAttachedChange: (attached: boolean) => void
  /** The selection to send along, or "" for none. */
  selection: string
  onDismissSelection: () => void
  /** The page's highlights to send along; none, no chip. */
  highlights: PageHighlight[]
  onDismissHighlights: () => void
  onLeaveOutHighlight: (id: string) => void
  images: ComposerImages
  imageInput: ChatImageInput
  /** Images the user pasted or chose, to attach if the model reads them. */
  onImages: (files: File[]) => void
  /** Images the user tried to attach were not, the model reading none. */
  imagesRefused: boolean
  onDismissImagesRefused: () => void
}) {
  const [text, setText] = useState("")
  const readsImages = imageInput.allowance !== null
  const sendable = imagesSendable(images, imageInput)
  const canSend = !busy && sendable && (text.trim() !== "" || images.ready.length > 0)
  // Images attached on a model that reads them, which the user then changed.
  const unsupported = !readsImages && (imagesRefused || images.ready.length > 0)
  const tooMany = readsImages && !images.preparing && !sendable
  const placeholder =
    page && pageAttached
      ? i18n.t("sidePanel.chat.placeholder")
      : i18n.t("sidePanel.chat.placeholderNoPage")

  const send = () => {
    if (!canSend) return
    onSend(text.trim())
    setText("")
  }

  return (
    <div className="mx-auto w-full max-w-[640px] shrink-0 px-4 pb-3">
      <InputGroup>
        {(page ||
          selection ||
          highlights.length > 0 ||
          images.images.length > 0 ||
          unsupported) && (
          <InputGroupAddon align="block-start" className="flex-wrap gap-1.5">
            {images.images.map((image) => (
              <ComposerImageChip
                key={image.id}
                image={image}
                className={CHIP_CLASS_NAME}
                onRemove={() => images.remove(image.id)}
              />
            ))}
            {page && (
              <Attachment
                size="xs"
                state={pageAttached ? "done" : "idle"}
                className={CHIP_CLASS_NAME}
              >
                <AttachmentMedia>
                  <IconFileText />
                </AttachmentMedia>
                <AttachmentContent>
                  <AttachmentTitle className="font-normal" title={page.url}>
                    {pageAttached
                      ? page.title || page.url
                      : i18n.t("sidePanel.chat.context.attachPage")}
                  </AttachmentTitle>
                </AttachmentContent>
                <AttachmentActions>
                  <AttachmentAction
                    aria-label={
                      pageAttached
                        ? i18n.t("sidePanel.chat.context.detachPage")
                        : i18n.t("sidePanel.chat.context.attachPage")
                    }
                    title={
                      pageAttached
                        ? i18n.t("sidePanel.chat.context.detachPage")
                        : i18n.t("sidePanel.chat.context.attachPage")
                    }
                    onClick={() => onPageAttachedChange(!pageAttached)}
                  >
                    {pageAttached ? <IconX /> : <IconPlus />}
                  </AttachmentAction>
                </AttachmentActions>
              </Attachment>
            )}
            {selection && (
              <Attachment size="xs" className={CHIP_CLASS_NAME}>
                <AttachmentMedia>
                  <IconQuote />
                </AttachmentMedia>
                <AttachmentContent>
                  <AttachmentTitle className="font-normal" title={selection}>
                    {selection}
                  </AttachmentTitle>
                </AttachmentContent>
                <AttachmentActions>
                  <AttachmentAction
                    aria-label={i18n.t("sidePanel.chat.context.detachSelection")}
                    title={i18n.t("sidePanel.chat.context.detachSelection")}
                    onClick={onDismissSelection}
                  >
                    <IconX />
                  </AttachmentAction>
                </AttachmentActions>
              </Attachment>
            )}
            {highlights.length > 0 && (
              <HighlightsChip
                highlights={highlights}
                onDismiss={onDismissHighlights}
                onLeaveOut={onLeaveOutHighlight}
              />
            )}
            {tooMany && (
              <p role="status" className={`${NOTE_CLASS_NAME} text-destructive`}>
                {i18n.t("sidePanel.chat.images.tooMany")}
              </p>
            )}
            {unsupported && (
              <p
                role="status"
                className={`${NOTE_CLASS_NAME} flex items-start gap-1 text-muted-foreground`}
              >
                <span className="min-w-0 flex-1">
                  <ImagesUnsupportedNote settingsProviderId={imageInput.settingsProviderId} />
                </span>
                {imagesRefused && images.ready.length === 0 && (
                  <button
                    type="button"
                    className="shrink-0 hover:text-foreground"
                    aria-label={i18n.t("sidePanel.chat.images.close")}
                    title={i18n.t("sidePanel.chat.images.close")}
                    onClick={onDismissImagesRefused}
                  >
                    <IconX className="size-3.5" />
                  </button>
                )}
              </p>
            )}
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onPaste={(event) => {
            // With no image to attach, the textarea pastes the text.
            const files = pastedImageFiles(event.clipboardData)
            if (files.length === 0) return
            event.preventDefault()
            onImages(files)
          }}
          onKeyDown={(event) => {
            // Enter sends; Shift+Enter breaks the line. An Enter that picks a
            // candidate in an input method is the input method's.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            send()
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          rows={1}
          className="max-h-40 min-h-10 text-base!"
        />
        <InputGroupAddon align="block-end">
          <ImageAttachMenu
            readsImages={readsImages}
            settingsProviderId={imageInput.settingsProviderId}
            onFiles={onImages}
          />
          <ChatModelSelect />
          <WebAccessToggle />
          {busy ? (
            <InputGroupButton
              size="icon-xs"
              variant="default"
              className="ml-auto rounded-full"
              aria-label={i18n.t("sidePanel.chat.stop")}
              title={i18n.t("sidePanel.chat.stop")}
              onClick={onStop}
            >
              <IconPlayerStopFilled />
            </InputGroupButton>
          ) : (
            <InputGroupButton
              size="icon-xs"
              variant="default"
              className="ml-auto rounded-full aria-disabled:pointer-events-none aria-disabled:opacity-40"
              aria-label={i18n.t("sidePanel.chat.send")}
              title={i18n.t("sidePanel.chat.send")}
              // Not `disabled`: the group dims as a whole around a disabled control.
              aria-disabled={!canSend}
              onClick={send}
            >
              <IconArrowUp />
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}
