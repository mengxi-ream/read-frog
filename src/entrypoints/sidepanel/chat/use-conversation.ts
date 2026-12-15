import type { ChatConversationSnapshot } from "@/utils/chat/types"
import { useCallback, useEffect, useRef, useState } from "react"
import { storage } from "#imports"
import { sidePanelChatKey } from "@/utils/chat/current-conversation"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"

const log = createLogger("sidepanel/chat/conversation")

/**
 * Which conversation a window's panel shows. Kept for the browser session, by
 * window (`sidePanelChatKey`): a panel closed and opened again is a new page,
 * and it has to come back to the conversation it was in. Edge 158 and Chrome
 * 158 keep the page across a tab switch; earlier versions of Edge have loaded
 * some panels anew on one as well (MicrosoftEdge-Extensions #222).
 */
function keepForWindow(windowId: number, chatId: string): void {
  void storage.setItem(sidePanelChatKey(windowId), chatId).catch((error: unknown) => {
    log.warn("Could not keep the window's conversation", { error })
  })
}

export interface CurrentConversation {
  /** Null until the window's conversation is known. */
  chatId: string | null
  open: (chatId: string) => void
  startNew: () => void
}

export function useCurrentConversation(windowId: number | null): CurrentConversation {
  const [chatId, setChatId] = useState<string | null>(null)
  /** The conversation shown, for a read of the window's that ends after another was opened. */
  const shown = useRef<string | null>(null)

  const show = useCallback((id: string) => {
    shown.current = id
    setChatId(id)
  }, [])

  useEffect(() => {
    if (windowId === null) return undefined
    let cancelled = false
    const settle = (stored: string | null) => {
      if (cancelled) return
      const id = shown.current ?? stored ?? getRandomUUID()
      // Kept as soon as it is made up: a panel that loads again before the
      // window has one would start another, and leave this one's answer unseen.
      if (id !== stored) keepForWindow(windowId, id)
      show(id)
    }
    storage.getItem<string>(sidePanelChatKey(windowId)).then(settle, (error: unknown) => {
      log.warn("Could not read the window's conversation", { error })
      settle(null)
    })
    return () => {
      cancelled = true
    }
  }, [windowId, show])

  // The background points the window at a conversation too: the one a
  // question asked under a selection toolbar card starts.
  useEffect(() => {
    if (windowId === null) return undefined
    return storage.watch<string>(sidePanelChatKey(windowId), (next) => {
      if (next && next !== shown.current) show(next)
    })
  }, [windowId, show])

  const open = useCallback(
    (next: string) => {
      show(next)
      if (windowId !== null) keepForWindow(windowId, next)
    },
    [windowId, show],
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
