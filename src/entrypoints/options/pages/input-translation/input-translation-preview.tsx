import type { CSSProperties, ReactNode } from "react"
import {
  IconDotsVertical,
  IconMoodSmile,
  IconPackage,
  IconPaperclip,
  IconPhone,
  IconSend,
  IconSpace,
} from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { contentLocaleFor } from "@/utils/layout-host/labels"
import { formatHotkeyParts } from "@/utils/os"
import { isShortcutEmpty } from "@/utils/shortcut"
import { cn } from "@/utils/styles/utils"
import {
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewStage,
} from "../../components/feature-preview"
import { PREVIEW_CONVERSATIONS } from "./preview-conversation"

// One 8-second loop: the reply is typed, the keys go down, the spinner turns, the translation
// takes the reply's place and stays a while. Each element's resting style is the frame the loop
// holds, with the translation in the reply's place, which is what shows when motion is reduced.
const LOOP = "8s linear infinite"
const LOOP_CSS = `
@keyframes rf-input-preview-type { 0%, 5% { clip-path: inset(0 100% 0 0) } 28%, 100% { clip-path: inset(0) } }
@keyframes rf-input-preview-reply { 0%, 58% { opacity: 1 } 59%, 100% { opacity: 0 } }
@keyframes rf-input-preview-translation { 0%, 59% { opacity: 0 } 62%, 92% { opacity: 1 } 97%, 100% { opacity: 0 } }
@keyframes rf-input-preview-spinner { 0%, 44% { opacity: 0 } 45%, 58% { opacity: 1 } 59%, 100% { opacity: 0 } }
@keyframes rf-input-preview-spin { to { transform: rotate(360deg) } }
@keyframes rf-input-preview-key0 { 0%, 31% { transform: none; background: var(--key) } 32%, 58% { transform: translateY(1.5px); background: var(--key-down) } 59%, 100% { transform: none; background: var(--key) } }
@keyframes rf-input-preview-key1 { 0%, 35% { transform: none; background: var(--key) } 36%, 58% { transform: translateY(1.5px); background: var(--key-down) } 59%, 100% { transform: none; background: var(--key) } }
@keyframes rf-input-preview-key2 { 0%, 39% { transform: none; background: var(--key) } 40%, 58% { transform: translateY(1.5px); background: var(--key-down) } 59%, 100% { transform: none; background: var(--key) } }
@media (prefers-reduced-motion: reduce) { .rf-input-preview * { animation: none !important } }
`

const loop = (name: string): CSSProperties => ({ animation: `rf-input-preview-${name} ${LOOP}` })

/**
 * The keys that run input translation, as the settings have them: three spaces pressed one after
 * another, or the shortcut's keys pressed together. A custom shortcut that was cleared runs
 * nothing, so it draws no keys.
 */
function TriggerKeys() {
  const { hotkey, shortcut } = useAtomValue(configFieldsAtomMap.inputTranslation)
  const shortcutParts =
    hotkey === "custom" ? (isShortcutEmpty(shortcut) ? [] : formatHotkeyParts(shortcut)) : null
  const keys: Array<{ id: string; face: ReactNode; style: CSSProperties }> = shortcutParts
    ? shortcutParts.map((part) => ({ id: part, face: part, style: loop("key2") }))
    : [0, 1, 2].map((index) => ({
        id: `space-${index}`,
        face: <IconSpace className="size-4" />,
        style: loop(`key${index}`),
      }))
  return (
    <KbdGroup className="gap-1.5 [--key-down:#eef4e8] [--key:#fff] dark:[--key-down:#33402c] dark:[--key:#262626]">
      {keys.map((key) => (
        <Kbd
          key={key.id}
          className={cn(
            "h-6 min-w-6 rounded-md border border-neutral-200 bg-(--key) px-1.5 text-[12px] text-neutral-600 shadow-[0_1.5px_0_rgb(0_0_0/0.10)]",
            "dark:border-neutral-700 dark:text-neutral-300 dark:shadow-[0_1.5px_0_rgb(0_0_0/0.5)]",
            !shortcutParts && "w-11",
          )}
          style={key.style}
        >
          {key.face}
        </Kbd>
      ))}
    </KbdGroup>
  )
}

/** The spinner input translation shows at the input's right while it works (use-input-translation.ts). */
function Spinner() {
  return (
    <span
      className="box-content block size-2.5 rounded-full border-3 border-[#e5e5e5] border-t-[oklch(76.034%_0.12361_82.191)]"
      style={{ animation: "rf-input-preview-spin 0.6s linear infinite" }}
    />
  )
}

function Caret() {
  return (
    <span className="ml-px inline-block h-[14px] w-px translate-y-[2px] bg-neutral-800 dark:bg-neutral-200" />
  )
}

function ChatHeader() {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2.5 border-b border-[#f0f0f0] px-4 dark:border-neutral-800">
      <span className="size-6 rounded-full bg-[#c9d6ee] dark:bg-[#3c4a63]" />
      <div className="flex flex-col gap-1">
        <span className="h-2 w-20 rounded-full bg-neutral-300 dark:bg-neutral-600" />
        <span className="h-1.5 w-12 rounded-full bg-neutral-200 dark:bg-neutral-700" />
      </div>
      <span className="ml-auto flex items-center gap-3.5 text-neutral-400 dark:text-neutral-500">
        <IconPhone className="size-4" />
        <IconDotsVertical className="size-4" />
      </span>
    </div>
  )
}

/**
 * A chat with a client, who has sent a product and asked for a price. The reply in the box below
 * is typed in the reader's language, and after the keys it is in the client's.
 */
export function InputTranslationPreview() {
  const { targetCode } = useAtomValue(configFieldsAtomMap.language)
  const conversation = PREVIEW_CONVERSATIONS[contentLocaleFor(targetCode)]
  return (
    <PreviewBackdrop
      role="img"
      aria-label={i18n.t("options.inputTranslation.demoImageAlt")}
      className="rf-input-preview"
    >
      <style>{LOOP_CSS}</style>
      <PreviewStage>
        <PreviewBrowserWindow className="inset-x-[70px] top-[26px]">
          <div className="flex h-full flex-col">
            <ChatHeader />
            {/* Kept to the bottom like a chat's history, so a longer reply pushes the top out. */}
            <div className="flex min-h-0 flex-1 flex-col items-start justify-end gap-2 overflow-hidden px-5 pb-3">
              <div className="flex items-center gap-2.5 rounded-2xl rounded-bl-md border border-neutral-200 p-2 pr-5 dark:border-neutral-700">
                <span className="flex size-9 items-center justify-center rounded-lg bg-[#eef1f5] text-neutral-400 dark:bg-neutral-800 dark:text-neutral-500">
                  <IconPackage className="size-5" />
                </span>
                <span className="flex flex-col gap-1.5">
                  <span className="h-2 w-24 rounded-full bg-neutral-300 dark:bg-neutral-600" />
                  <span className="h-1.5 w-14 rounded-full bg-neutral-200 dark:bg-neutral-700" />
                </span>
              </div>
              <p className="max-w-[80%] rounded-2xl rounded-tl-md bg-neutral-100 px-3 py-2 text-[12.5px] leading-[18px] dark:bg-neutral-800">
                {conversation.clientMessage}
              </p>
            </div>
            <div className="border-t border-[#f0f0f0] px-5 pt-3 pb-3 dark:border-neutral-800">
              {/* The reply and its translation share one cell, so the box keeps its height. */}
              <div className="relative grid min-h-[50px] rounded-xl border border-neutral-200 px-3 py-[7px] pr-9 text-[12.5px] leading-[18px] text-neutral-800 dark:border-neutral-700 dark:text-neutral-200">
                <span className="col-start-1 row-start-1 opacity-0" style={loop("reply")}>
                  <span className="block" style={loop("type")}>
                    {conversation.reply}
                    <Caret />
                  </span>
                </span>
                <span className="col-start-1 row-start-1" style={loop("translation")}>
                  {conversation.translatedReply}
                  <Caret />
                </span>
                <span
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 opacity-0"
                  style={loop("spinner")}
                >
                  <Spinner />
                </span>
              </div>
              <div className="mt-2 flex items-center gap-3 text-neutral-400 dark:text-neutral-500">
                <IconMoodSmile className="size-4" />
                <IconPaperclip className="size-4" />
                <span className="ml-auto">
                  <TriggerKeys />
                </span>
                <span className="flex size-7 items-center justify-center rounded-full bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900">
                  <IconSend className="size-3.5" />
                </span>
              </div>
            </div>
          </div>
        </PreviewBrowserWindow>
      </PreviewStage>
    </PreviewBackdrop>
  )
}
