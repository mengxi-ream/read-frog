import type { ChatConversationSnapshot } from "@/utils/chat/types"
import { useCallback, useEffect, useState } from "react"
import { storage } from "#imports"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"

const log = createLogger("sidepanel/chat/conversation")

/**
 * Which conversation a window's panel shows. Kept for the browser session, by
 * window: Edge loads the panel anew on every tab switch, and it has to come
 * back to the conversation it was in.
 */
function currentChatKey(windowId: number) {
  return `session:sidePanelChat:${windowId}` as const
}

export interface CurrentConversation {
  /** Null until the window's conversation is known. */
  chatId: string | null
  open: (chatId: string) => void
  startNew: () => void
}

export function useCurrentConversation(windowId: number | null): CurrentConversation {
  const [chatId, setChatId] = useState<string | null>(null)

  useEffect(() => {
    if (windowId === null) return undefined
    let cancelled = false
    storage.getItem<string>(currentChatKey(windowId)).then(
      (stored) => {
        if (!cancelled) setChatId((current) => current ?? stored ?? getRandomUUID())
      },
      (error: unknown) => {
        log.warn("Could not read the window's conversation", { error })
        if (!cancelled) setChatId((current) => current ?? getRandomUUID())
      },
    )
    return () => {
      cancelled = true
    }
  }, [windowId])

  const open = useCallback(
    (next: string) => {
      setChatId(next)
      if (windowId !== null) {
        void storage.setItem(currentChatKey(windowId), next).catch((error: unknown) => {
          log.warn("Could not keep the window's conversation", { error })
        })
      }
    },
    [windowId],
  )

  const startNew = useCallback(() => open(getRandomUUID()), [open])

  return { chatId, open, startNew }
}

/** The conversation as the background has it: undefined while it is read, null when it has no message yet. */
export function useConversationSnapshot(
  chatId: string | null,
): ChatConversationSnapshot | null | undefined {
  const [loaded, setLoaded] = useState<{
    chatId: string
    snapshot: ChatConversationSnapshot | null
  }>()

  useEffect(() => {
    if (chatId === null) return undefined
    let cancelled = false
    sendMessage("chatLoad", { chatId }).then(
      (snapshot) => {
        if (!cancelled) setLoaded({ chatId, snapshot })
      },
      (error: unknown) => {
        log.error("Could not load the conversation", { error })
        if (!cancelled) setLoaded({ chatId, snapshot: null })
      },
    )
    return () => {
      cancelled = true
    }
  }, [chatId])

  return loaded?.chatId === chatId ? loaded.snapshot : undefined
}
