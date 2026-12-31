import type { ChatConversationSummary } from "@/utils/chat/types"
import { IconHistory, IconTrash } from "@tabler/icons-react"
import { useState } from "react"
import { Badge } from "@/components/ui/base-ui/badge"
import { Button } from "@/components/ui/base-ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"

const log = createLogger("sidepanel/chat/history")

/** The conversations kept on this device, newest first: open one, or delete it. */
export function ChatHistory({
  currentChatId,
  onOpen,
  onDeleted,
}: {
  currentChatId: string | null
  onOpen: (chatId: string) => void
  /** The conversation showing was deleted. */
  onDeleted: () => void
}) {
  const [open, setOpen] = useState(false)
  const [conversations, setConversations] = useState<ChatConversationSummary[] | null>(null)

  const load = () => {
    sendMessage("chatList").then(setConversations, (error: unknown) => {
      log.error("Could not list the conversations", { error })
      setConversations([])
    })
  }

  const remove = (chatId: string) => {
    setConversations((current) => current?.filter((item) => item.id !== chatId) ?? null)
    sendMessage("chatDelete", { chatId }).then(
      () => {
        if (chatId === currentChatId) onDeleted()
      },
      (error: unknown) => log.error("Could not delete the conversation", { error }),
    )
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) load()
      }}
    >
      <PopoverTrigger
        render={
          <Button
            variant="ghost-secondary"
            size="icon"
            title={i18n.t("sidePanel.chat.history")}
            aria-label={i18n.t("sidePanel.chat.history")}
          />
        }
      >
        <IconHistory className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 gap-0 p-1">
        {conversations?.length === 0 && (
          <p className="px-2 py-3 text-center text-sm text-muted-foreground">
            {i18n.t("sidePanel.chat.historyEmpty")}
          </p>
        )}
        <ul className="max-h-80 overflow-y-auto">
          {conversations?.map((conversation) => (
            <li
              key={conversation.id}
              className={cn(
                "group/row flex items-center rounded-md hover:bg-muted",
                conversation.id === currentChatId && "bg-muted",
              )}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm outline-none focus-visible:underline touch:min-h-11"
                onClick={() => {
                  onOpen(conversation.id)
                  setOpen(false)
                }}
              >
                <span dir="auto" className="truncate">
                  {conversation.title || i18n.t("sidePanel.chat.newChat")}
                </span>
                {conversation.waiting && (
                  <Badge variant="outline" size="sm" className="shrink-0">
                    {i18n.t("sidePanel.chat.approval.waiting")}
                  </Badge>
                )}
              </button>
              <Button
                variant="ghost-secondary"
                size="icon-xs"
                className="mr-1 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 touch:mx-2.5 touch:opacity-100"
                title={i18n.t("sidePanel.chat.deleteConversation")}
                aria-label={i18n.t("sidePanel.chat.deleteConversation")}
                onClick={() => remove(conversation.id)}
              >
                <IconTrash />
              </Button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
