import type { ChatTransport } from "ai"
import type {
  ChatCallDecision,
  ChatErrorPayload,
  ChatPortRequest,
  ChatPortResponse,
  ChatUIMessage,
  ChatUIMessageChunk,
} from "@/utils/chat/types"
import { browser } from "#imports"
import { CHAT_PORT_NAME } from "@/utils/chat/types"
import { i18n } from "@/utils/i18n"

/** As often as the other stream ports ping: under Chrome's 30 seconds to an idle service worker. */
const PING_INTERVAL_MS = 20_000

/** A turn that failed, with what the background said the user can do about it. */
export class ChatTurnError extends Error {
  constructor(readonly payload: ChatErrorPayload) {
    super(payload.message)
    this.name = "ChatTurnError"
  }
}

/**
 * What the panel says with a request, as the chat's request `metadata`. With a
 * new message: which tab it is about (null when the page was left out). The
 * background keeps that, so an answer started again later is not told a tab.
 * With a resume, in place of attaching to a turn that is running: to go on
 * with the turn that failed or was cut off (`continueTurn`), and then whether
 * without the conversation's images, which the model could not take
 * (`dropImages`); or with the one that waits for the user, as they answered
 * its calls (`decisions`).
 */
export interface ChatRequestMetadata {
  tabId?: number | null
  continueTurn?: boolean
  dropImages?: boolean
  decisions?: ChatCallDecision[]
}

function readMetadata(metadata: unknown): {
  tabId: number | null
  continueTurn: boolean
  dropImages: boolean
  decisions: ChatCallDecision[] | null
} {
  const { tabId, continueTurn, dropImages, decisions } = (metadata ?? {}) as ChatRequestMetadata
  return {
    tabId: typeof tabId === "number" ? tabId : null,
    continueTurn: continueTurn === true,
    dropImages: dropImages === true,
    decisions: Array.isArray(decisions) ? decisions : null,
  }
}

/**
 * Opens a port to the background's turn and returns what it streams. With
 * `reconnect`, resolves to null when no turn is there to attach to.
 *
 * Aborting the signal only stops reading: the turn runs on in the background.
 * The chat aborts it for more than the stop button, such as when its view is
 * taken down, so stopping the turn is asked for apart (`chatStop`).
 */
async function openTurn(
  request: Exclude<ChatPortRequest, { type: "ping" }>,
  signal: AbortSignal | undefined,
): Promise<ReadableStream<ChatUIMessageChunk> | null> {
  const port = browser.runtime.connect({ name: CHAT_PORT_NAME })
  const post = (message: ChatPortRequest) => {
    try {
      port.postMessage(message)
    } catch {
      // The port is gone; its disconnect ends the stream.
    }
  }

  return await new Promise((resolve) => {
    let over = false
    let controller!: ReadableStreamDefaultController<ChatUIMessageChunk>
    const ping = setInterval(() => post({ type: "ping" }), PING_INTERVAL_MS)

    const finish = (end: () => void) => {
      if (over) return
      over = true
      clearInterval(ping)
      signal?.removeEventListener("abort", detach)
      end()
      try {
        port.disconnect()
      } catch {
        // Already closed.
      }
    }

    function detach() {
      finish(() => controller.close())
    }

    const stream = new ReadableStream<ChatUIMessageChunk>({
      start(streamController) {
        controller = streamController
      },
      // The reader went away without stopping the turn: only detach.
      cancel() {
        finish(() => {})
      },
    })

    port.onMessage.addListener((message: unknown) => {
      const response = message as ChatPortResponse
      switch (response.type) {
        case "chunk":
          resolve(stream)
          if (!over) controller.enqueue(response.chunk)
          break
        case "end":
          resolve(stream)
          finish(() => controller.close())
          break
        case "error":
          resolve(stream)
          finish(() => controller.error(new ChatTurnError(response.error)))
          break
        default:
          // `idle`: nothing is running for this conversation.
          finish(() => controller.close())
          resolve(null)
          break
      }
    })

    // The background went away mid-turn: the extension was reloaded, or the
    // browser stopped its service worker.
    port.onDisconnect.addListener(() => {
      resolve(stream)
      finish(() =>
        controller.error(
          new ChatTurnError({
            message: i18n.t("sidePanel.chat.errors.disconnected"),
            reason: "network",
          }),
        ),
      )
    })

    if (signal?.aborted) {
      detach()
      resolve(stream)
      return
    }
    signal?.addEventListener("abort", detach)
    post(request)
    // A turn that was asked for is there to read at once; one to attach to
    // is known only by the first thing the background says.
    if (request.type === "send") resolve(stream)
  })
}

/**
 * The side panel's end of a Chat turn. The turn runs in the background, so
 * this sends only what the background does not have: the user's new message
 * and which tab it is about, or their answers to the calls that wait for them.
 * The conversation itself is the background's.
 */
export const portChatTransport: ChatTransport<ChatUIMessage> = {
  // Attaching to a turn replays it from its first part.
  resumeStreamIsReplay: true,

  async sendMessages({ trigger, chatId, messages, abortSignal, metadata }) {
    const base = { type: "send", chatId } as const
    const last = messages.at(-1)
    const stream = await openTurn(
      trigger === "regenerate-message"
        ? { ...base, trigger }
        : last?.role === "user"
          ? {
              ...base,
              trigger: "submit-message",
              message: last,
              tabId: readMetadata(metadata).tabId,
            }
          : { ...base, trigger: "continue" },
      abortSignal,
    )
    return stream!
  },

  async reconnectToStream({ chatId, abortSignal, metadata }) {
    const { continueTurn, dropImages, decisions } = readMetadata(metadata)
    return await openTurn(
      decisions
        ? { type: "send", chatId, trigger: "decide", decisions }
        : continueTurn
          ? { type: "send", chatId, trigger: "continue", ...(dropImages && { dropImages }) }
          : { type: "reconnect", chatId },
      abortSignal,
    )
  },
}
