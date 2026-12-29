import type { Browser } from "#imports"
import type {
  ChatErrorPayload,
  ChatPortRequest,
  ChatPortResponse,
  ChatSendRequest,
  ChatUIMessageChunk,
} from "@/utils/chat/types"
import { browser } from "#imports"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { extractAISDKErrorMessage } from "@/utils/error/extract-message"
import { createLogger } from "@/utils/logging/logger"
import { startChatTurn } from "./turn"

const log = createLogger("background/chat/runs")

/**
 * How long a turn that ended stays to be attached to. A panel that was
 * reloading while the turn ended read the conversation before the end was
 * saved; attaching within this replays the turn to it, end included.
 */
const ENDED_RUN_KEPT_MS = 10_000
/**
 * Chrome stops a service worker that has seen no event for 30 seconds, and a
 * response streaming in from a provider is not one. A turn nobody is attached
 * to, because the panel was closed or is reloading, would be stopped mid-answer.
 */
const KEEP_ALIVE_MS = 20_000

type Listener = (response: ChatPortResponse) => void

/** One turn as it runs: what it has streamed so far, and who is reading it. */
interface ChatRun {
  /** Everything streamed, kept for whoever attaches later. */
  chunks: ChatUIMessageChunk[]
  listeners: Set<Listener>
  /** How the turn ended, once it has. */
  ended: Extract<ChatPortResponse, { type: "end" | "error" }> | null
  abort: AbortController
  done: Promise<void>
  /** Resolves once the turn has saved the conversation it opened, or could not run. */
  opened: Promise<void>
}

/** The turn that is running, or just ended, for each conversation. */
const runs = new Map<string, ChatRun>()

let backgroundReady: () => Promise<unknown> = async () => {}

/**
 * `ready` resolves once the background has its config and its language. A turn
 * waits for it: a port can wake the service worker, and the turn's system
 * prompt names things in the interface language.
 */
export function setChatBackgroundReady(ready: () => Promise<unknown>): void {
  backgroundReady = ready
}

let keepAliveTimer: ReturnType<typeof setInterval> | undefined

function updateKeepAlive(): void {
  const running = [...runs.values()].some((current) => current.ended === null)
  if (running && keepAliveTimer === undefined) {
    // Any extension API call counts as an event.
    keepAliveTimer = setInterval(() => void browser.runtime.getPlatformInfo(), KEEP_ALIVE_MS)
  } else if (!running && keepAliveTimer !== undefined) {
    clearInterval(keepAliveTimer)
    keepAliveTimer = undefined
  }
}

function toErrorPayload(error: unknown): ChatErrorPayload {
  return { message: extractAISDKErrorMessage(error), reason: classifyFailureReason(error) }
}

function broadcast(current: ChatRun, response: ChatPortResponse): void {
  for (const listener of current.listeners) listener(response)
}

async function runTurn(
  chatId: string,
  current: ChatRun,
  request: ChatSendRequest,
  markOpened: () => void,
): Promise<void> {
  let ended: ChatRun["ended"] = { type: "end" }
  try {
    await backgroundReady()
    const turn = await startChatTurn(request, current.abort.signal)
    markOpened()
    const reader = turn.stream.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      // A copy: the AI SDK keeps a data part's chunk as the answer's part and
      // changes it in place when the part is updated, and what is replayed to
      // a panel that attaches later has to be each chunk as it was sent.
      const chunk = structuredClone(value)
      current.chunks.push(chunk)
      broadcast(current, { type: "chunk", chunk })
    }
  } catch (error) {
    log.error("A Chat turn could not run", { error })
    ended = { type: "error", error: toErrorPayload(error) }
  }
  markOpened()

  current.ended = ended
  broadcast(current, ended)
  updateKeepAlive()
  setTimeout(() => {
    if (runs.get(chatId) === current) runs.delete(chatId)
  }, ENDED_RUN_KEPT_MS)
}

/** Whether a turn is running for the conversation: only then is its answer one still being written. */
export function isChatRunning(chatId: string): boolean {
  return runs.get(chatId)?.ended === null
}

/**
 * Starts a turn, or returns the one that is running. One conversation runs
 * one turn at a time. A request to go on with a turn, or to answer again,
 * that finds one running is that turn asked for twice, and is given it: a
 * second one would stop the first. A new message does stop the turn that is
 * running, and waits until that one has saved what it had, since both write
 * the same conversation; so does any request that finds a turn being stopped.
 */
function startRun(request: ChatSendRequest): ChatRun {
  const previous = runs.get(request.chatId)
  if (
    previous?.ended === null &&
    !previous.abort.signal.aborted &&
    request.trigger !== "submit-message"
  ) {
    return previous
  }
  let markOpened = () => {}
  const current: ChatRun = {
    chunks: [],
    listeners: new Set(),
    ended: null,
    abort: new AbortController(),
    done: Promise.resolve(),
    opened: new Promise((resolve) => {
      markOpened = resolve
    }),
  }
  runs.set(request.chatId, current)
  current.done = (async () => {
    if (previous) {
      previous.abort.abort()
      await previous.done
    }
    await runTurn(request.chatId, current, request, markOpened)
  })()
  updateKeepAlive()
  return current
}

/** Sends the listener the turn from its start, then as it goes on. Returns how to detach. */
function attach(current: ChatRun, listener: Listener): () => void {
  for (const chunk of current.chunks) listener({ type: "chunk", chunk })
  if (current.ended) {
    listener(current.ended)
    return () => {}
  }
  current.listeners.add(listener)
  return () => current.listeners.delete(listener)
}

/**
 * Starts a turn that no panel is attached to yet, as a question asked under a
 * selection toolbar card does. It runs as one whose panel was closed: the
 * panel attaches when it opens on the conversation (`reconnect`). Resolves
 * once the turn has saved the conversation with the question in it, so that
 * a panel that loads it from then on finds the question there.
 */
export async function startChatRunInBackground(request: ChatSendRequest): Promise<void> {
  await startRun(request).opened
}

/** Stops the conversation's turn, and resolves once it has saved what it had. */
export async function stopChatRun(chatId: string): Promise<void> {
  const current = runs.get(chatId)
  if (!current) return
  current.abort.abort()
  await current.done
}

/**
 * The side panel's end of a turn. A port that closes only detaches: the turn
 * runs on, and the panel attaches again when it is back (`reconnect`). What
 * stops a turn is asked for apart: the stop button and deleting its
 * conversation (`stopChatRun`), and a new message sent to the same
 * conversation (`startRun`).
 */
export function handleChatPort(port: Browser.runtime.Port): void {
  let detach: (() => void) | undefined
  let connected = true

  const post: Listener = (response) => {
    if (!connected) return
    try {
      port.postMessage(response)
    } catch (error) {
      log.warn("Could not post to the Chat port", { error })
    }
  }

  port.onMessage.addListener((message: unknown) => {
    const request = message as ChatPortRequest
    switch (request.type) {
      case "send":
        detach?.()
        detach = attach(startRun(request), post)
        break
      case "reconnect": {
        const current = runs.get(request.chatId)
        if (!current) {
          post({ type: "idle" })
          break
        }
        detach?.()
        detach = attach(current, post)
        break
      }
      default:
        // A ping: only there to keep the port, and with it this worker, awake.
        break
    }
  })

  port.onDisconnect.addListener(() => {
    connected = false
    detach?.()
  })
}
