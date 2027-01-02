import type { ReactNode } from "react"
import type { ChatFollowUpRequest, ChatFollowUpResult } from "@/utils/chat/types"
import {
  IconArrowUp,
  IconChevronLeft,
  IconInfoCircle,
  IconMessageCircle,
} from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { createContext, use, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import { toastManager } from "@/components/ui/base-ui/toast"
import { SelectionPopover, useSelectionPopoverClose } from "@/components/ui/selection-popover"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getSidePanelShortcuts } from "@/utils/constants/side-panel-shortcuts"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { formatHotkeyParts } from "@/utils/os"
import { isShortcutEmpty } from "@/utils/shortcut"
import { isPhoneOrTabletBrowser, isSidePanelEnabled } from "@/utils/side-panel"
import { AutoFitTextarea, focusAtEnd, textEditKeyHandlers } from "./text-edit"

/** What a selection card gives its footer so that a question about it can go to Chat. */
export interface SelectionFollowUp {
  /** What the question box says while it is empty, where a card has more to ask for than most. */
  placeholder?: string
  /** The card as it is when the question is sent. */
  getCard: () => ChatFollowUpRequest["card"]
  /** The card is still being answered: a question waits until it is. */
  pending: boolean
  /**
   * Changes when the card is about other text, as when a pinned popover shows a
   * new selection: a question being written about the last one goes with it.
   */
  sessionKey: string
}

/**
 * Sends a question asked under a card to Chat, through the background, which starts the
 * conversation. A page's card has it open the side panel beside the page; a card in the side panel
 * names its panel and the page beside it (`sidePanelChatFollowUp`), and the conversation opens in
 * that panel.
 */
export type SendSelectionFollowUp = (request: ChatFollowUpRequest) => Promise<ChatFollowUpResult>

export const SelectionFollowUpSendContext = createContext<SendSelectionFollowUp>((request) =>
  sendMessage("chatFollowUp", request),
)

/**
 * Whether a selection card offers Ask follow-up, in place of its provider
 * picker: not with the side panel, which answers it, off in simple mode.
 */
export function useSelectionFollowUpOn(): boolean {
  const sidePanel = useAtomValue(configFieldsAtomMap.sidePanel)
  return isSidePanelEnabled({ sidePanel })
}

// Stands in for the keys in the localized text, which draws them as key caps.
const KEYS_MARK = "\uE000"

/**
 * The side panel didn't open for the question, as where the page can't show
 * it: the answer waits in Chat, and this says how to get to it.
 */
function WaitingInSidebarNote() {
  const sidePanel = useAtomValue(configFieldsAtomMap.sidePanel)
  const shortcut = getSidePanelShortcuts(sidePanel).panel
  const hasKeys = !isPhoneOrTabletBrowser() && !isShortcutEmpty(shortcut)
  const keys = hasKeys ? formatHotkeyParts(shortcut) : []
  const [before, after] =
    keys.length > 0
      ? i18n.t("action.followUpWaitingShortcut", [KEYS_MARK]).split(KEYS_MARK)
      : [i18n.t("action.followUpWaiting")]

  return (
    <SelectionPopover.Footer
      role="status"
      className="items-start gap-2 border-t text-sm text-muted-foreground"
    >
      <IconInfoCircle className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        {before}
        {after !== undefined && (
          <>
            <KbdGroup className="align-middle">
              {keys.map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
            </KbdGroup>
            {after}
          </>
        )}
      </p>
    </SelectionPopover.Footer>
  )
}

/**
 * A selection card's footer with Ask follow-up where the provider picker
 * would be. Pressing it turns the footer into a question box (‹, the question,
 * send); the question goes to Chat in the side panel, in a new conversation
 * that starts with the card. `actions` are the card's buttons on the right.
 */
export function SelectionFollowUpFooter({
  actions,
  className,
  followUp,
}: {
  actions: ReactNode
  className?: string
  followUp: SelectionFollowUp
}) {
  const close = useSelectionPopoverClose()
  const sendFollowUp = use(SelectionFollowUpSendContext)
  // "back" is "idle" come back to from the question box, whose button takes the focus again.
  const [stage, setStage] = useState<"idle" | "back" | "asking" | "waiting">("idle")
  const [question, setQuestion] = useState("")
  const [sending, setSending] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const askButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (stage === "asking") focusAtEnd(textareaRef.current)
    if (stage === "back") askButtonRef.current?.focus()
  }, [stage])

  const canSend = !sending && !followUp.pending && question.trim() !== ""
  const placeholder = followUp.placeholder ?? i18n.t("action.followUpPlaceholder")

  const back = () => setStage("back")

  const send = () => {
    if (!canSend) return
    setSending(true)
    const failed = () => {
      setSending(false)
      toastManager.add({ type: "error", title: i18n.t("action.followUpFailed") })
    }
    // Sent before anything is awaited: Chrome and Edge open the side panel only
    // while the key or click that sent the question is being handled.
    sendFollowUp({ question: question.trim(), card: followUp.getCard() }).then((result) => {
      if (!result.ok) {
        failed()
        return
      }
      setSending(false)
      // The conversation goes on in the side panel.
      if (result.shown) close()
      else setStage("waiting")
    }, failed)
  }

  if (stage === "waiting") return <WaitingInSidebarNote />

  if (stage === "asking") {
    return (
      <SelectionPopover.Footer
        className="items-end gap-1 border-t"
        {...textEditKeyHandlers({ onDone: send, onCancel: back })}
      >
        <Button
          variant="ghost-secondary"
          size="icon-sm"
          className="-ml-2"
          aria-label={i18n.t("action.followUpBack")}
          title={i18n.t("action.followUpBack")}
          onClick={back}
        >
          <IconChevronLeft />
        </Button>
        <AutoFitTextarea
          ref={textareaRef}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          // As tall as the buttons beside it on one line, so the footer keeps
          // its height until the question takes a second line.
          className="max-h-28 min-h-7 min-w-0 flex-1 rounded-none border-0 bg-transparent px-1 py-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <Button
          variant="default"
          size="icon-xs"
          className="mb-0.5 rounded-full aria-disabled:pointer-events-none aria-disabled:opacity-40"
          aria-label={i18n.t("action.followUpSend")}
          title={i18n.t("action.followUpSend")}
          // Not `disabled`: a button pressed to send would lose the focus while it is sent.
          aria-disabled={!canSend}
          onClick={send}
        >
          <IconArrowUp />
        </Button>
      </SelectionPopover.Footer>
    )
  }

  return (
    <SelectionPopover.Footer className={className}>
      <div className="max-w-52 min-w-0 flex-1">
        <Button
          ref={askButtonRef}
          variant="ghost-secondary"
          size="sm"
          className="-ml-2.5 max-w-full"
          disabled={followUp.pending}
          onClick={() => setStage("asking")}
        >
          <IconMessageCircle />
          <span className="truncate">{i18n.t("action.askFollowUp")}</span>
        </Button>
      </div>
      <div className="flex min-w-0 items-center gap-1">{actions}</div>
    </SelectionPopover.Footer>
  )
}
