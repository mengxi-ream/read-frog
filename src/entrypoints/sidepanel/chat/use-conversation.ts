import type { ConversationStore, CurrentConversation } from "../host/types"
import type { ChatConversationSnapshot } from "@/utils/chat/types"
import { useCallback, useEffect, useRef, useState } from "react"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"

const log = createLogger("sidepanel/chat/conversation")

/** Which conversation a panel shows, kept in `store`; null until the store is known. */
export function useStoredConversation(store: ConversationStore | null): CurrentConversation {
  const [chatId, setChatId] = useState<string | null>(null)
  /** The conversation shown, for a read of the store's that ends after another was opened. */
  const shown = useRef<string | null>(null)

  const show = useCallback((id: string) => {
    shown.current = id
    setChatId(id)
  }, [])

  const keep = useCallback(
    (id: string) => {
      void store?.keep(id).catch((error: unknown) => {
        log.warn("Could not keep the panel's conversation", { error })
      })
    },
    [store],
  )

  useEffect(() => {
    if (store === null) return undefined
    let cancelled = false
    const settle = (stored: string | null) => {
      if (cancelled) return
      const id = shown.current ?? stored ?? getRandomUUID()
      // Kept as soon as it is made up: a panel that loads again before the
      // store has one would start another, and leave this one's answer unseen.
      if (id !== stored) keep(id)
      show(id)
    }
    store.read().then(settle, (error: unknown) => {
      log.warn("Could not read the panel's conversation", { error })
      settle(null)
    })
    return () => {
      cancelled = true
    }
  }, [store, keep, show])

  // The background points the panel at a conversation too: one it opens Chat
  // with, such as for a question asked under a selection toolbar card.
  useEffect(() => {
    if (store === null) return undefined
    return store.watch((next) => {
      if (next !== shown.current) show(next)
    })
  }, [store, show])

  const open = useCallback(
    (next: string) => {
      show(next)
      keep(next)
    },
    [keep, show],
  )

  const startNew = useCallback(() => open(getRandomUUID()), [open])

  return { chatId, open, startNew }
}

/**
 * The conversation as the background has it: undefined while it is read, null
 * when it has no message yet and was not opened for an AI action either.
 */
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
