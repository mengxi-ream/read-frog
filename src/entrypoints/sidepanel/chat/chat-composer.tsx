import type { ActivePage } from "./use-active-page"
import type { ChatImageInput, ComposerImages } from "./use-composer-images"
import type { PageHighlight } from "@/utils/chat/types"
import {
  IconArrowUp,
  IconPhoto,
  IconPlayerStopFilled,
  IconPlus,
  IconSettings,
  IconWorld,
  IconWorldOff,
  IconX,
} from "@tabler/icons-react"
import { useAtom } from "jotai"
import { useRef, useState } from "react"
import ProviderSelector from "@/components/llm-providers/provider-selector"
import { useFeatureProvider } from "@/components/llm-providers/use-feature-providers"
import { Button } from "@/components/ui/base-ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupTextarea,
} from "@/components/ui/base-ui/input-group"
import { Switch } from "@/components/ui/base-ui/switch"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { ImagesUnsupportedNote, openProviderSettings } from "./chat-images"
import { ComposerChips } from "./composer-chips"
import { imageFilesOf, imagesSendable, pastedImageFiles } from "./use-composer-images"

const NOTE_CLASS_NAME = "w-full text-sm leading-normal"

function ChatModelSelect() {
  const { providers, providerId, setProviderId } = useFeatureProvider("chat")
  return (
    <ProviderSelector
      providers={providers}
      value={providerId}
      onChange={setProviderId}
      placeholder={i18n.t("sidePanel.chat.model")}
      triggerSize="sm"
      triggerNameClassName="leading-normal"
      // Its name starts 8px after the "+", as the chips' words do after their icon.
      className="-ml-0.5 w-auto max-w-full min-w-0 shrink border-transparent bg-transparent pl-1.5 leading-normal shadow-none hover:bg-muted dark:bg-transparent"
      selectContentProps={{ align: "start" }}
    />
  )
}

/**
 * The "+" beside the text: choosing images, and whether Chat may reach the
 * web. The web is a switch kept with Chat's model in the config, and the web
 * tools read it each time they are called: turned off, they reach nothing and
 * tell the model so. Turning it does not close the menu. Off shows only here,
 * by the globe crossed out. For a model that reads no images, the menu says so
 * where choosing them was, and where to say the user's own model does.
 */
function PlusMenu({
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
  const [chat, setChat] = useAtom(configFieldsAtomMap.chat)
  const web = chat.webAccess
  const label = i18n.t("sidePanel.chat.plusMenu")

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
          render={
            <Button size="icon-sm" variant="ghost-secondary" aria-label={label} title={label} />
          }
        >
          <IconPlus />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={6} className="w-56">
          {readsImages ? (
            <DropdownMenuItem onClick={() => input.current?.click()}>
              <IconPhoto />
              {i18n.t("sidePanel.chat.images.choose")}
            </DropdownMenuItem>
          ) : (
            <>
              <p className="px-2 py-1.5 text-sm leading-normal text-muted-foreground">
                <ImagesUnsupportedNote settingsProviderId={settingsProviderId} />
              </p>
              {settingsProviderId && (
                <DropdownMenuItem onClick={() => openProviderSettings(settingsProviderId)}>
                  <IconSettings />
                  {i18n.t("sidePanel.chat.images.openSettings")}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={web}
            closeOnClick={false}
            onClick={() => void setChat({ webAccess: !web })}
          >
            {web ? <IconWorld /> : <IconWorldOff />}
            <span className="flex-1">{i18n.t("sidePanel.chat.webAccess.label")}</span>
            <Switch
              size="sm"
              checked={web}
              tabIndex={-1}
              aria-hidden
              className="pointer-events-none"
            />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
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
    <div className="mx-auto w-full max-w-[640px] shrink-0 px-4 pb-4">
      <InputGroup>
        {(page ||
          selection ||
          highlights.length > 0 ||
          images.images.length > 0 ||
          unsupported) && (
          // Everything in the box starts 12px in: the chips, the text, the controls.
          <InputGroupAddon align="block-start" className="flex-wrap gap-1.5 px-3 pt-3">
            <ComposerChips
              page={page}
              pageAttached={pageAttached}
              onPageAttachedChange={onPageAttachedChange}
              selection={selection}
              onDismissSelection={onDismissSelection}
              highlights={highlights}
              onDismissHighlights={onDismissHighlights}
              onLeaveOutHighlight={onLeaveOutHighlight}
              images={images.images}
              onRemoveImage={images.remove}
              onRemoveImages={images.clear}
            />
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
                  <Button
                    variant="ghost-secondary"
                    size="icon-xs"
                    // A 24px target on an 18px line.
                    className="-my-[3px]"
                    aria-label={i18n.t("sidePanel.chat.images.close")}
                    title={i18n.t("sidePanel.chat.images.close")}
                    onClick={onDismissImagesRefused}
                  >
                    <IconX />
                  </Button>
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
          className="max-h-40 min-h-10 px-3 text-base! leading-relaxed"
        />
        <InputGroupAddon align="block-end" className="gap-1 px-3 pb-3">
          <PlusMenu
            readsImages={readsImages}
            settingsProviderId={imageInput.settingsProviderId}
            onFiles={onImages}
          />
          <ChatModelSelect />
          {busy ? (
            <Button
              size="icon-sm"
              className="ml-auto shrink-0 rounded-full"
              aria-label={i18n.t("sidePanel.chat.stop")}
              title={i18n.t("sidePanel.chat.stop")}
              onClick={onStop}
            >
              <IconPlayerStopFilled className="size-3.5" />
            </Button>
          ) : (
            <Button
              size="icon-sm"
              className="ml-auto shrink-0 rounded-full aria-disabled:pointer-events-none aria-disabled:opacity-40"
              aria-label={i18n.t("sidePanel.chat.send")}
              title={i18n.t("sidePanel.chat.send")}
              // Not `disabled`: the group dims as a whole around a disabled control.
              aria-disabled={!canSend}
              onClick={send}
            >
              <IconArrowUp />
            </Button>
          )}
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}
