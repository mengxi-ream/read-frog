import type { ChatTurn } from "../turn"
import type { ChatPortResponse, ChatSendRequest, ChatUIMessageChunk } from "@/utils/chat/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { handleChatPort, setChatBackgroundReady, stopChatRun } from "../runs"

const mocks = vi.hoisted(() => ({
  startChatTurn: vi.fn<(request: unknown, signal: AbortSignal) => Promise<unknown>>(),
}))

vi.mock("../turn", () => ({ startChatTurn: mocks.startChatTurn }))

/** A turn the test writes by hand: `push` streams a chunk, `end` finishes it. */
function controlledTurn() {
  let controller!: ReadableStreamDefaultController<ChatUIMessageChunk>
  let failure: ChatTurn["failure"] = () => null
  let signal!: AbortSignal
  const turn: ChatTurn = {
    stream: new ReadableStream({
      start(streamController) {
        controller = streamController
      },
    }),
    failure: () => failure(),
  }
  mocks.startChatTurn.mockImplementationOnce(async (_request, turnSignal) => {
    signal = turnSignal
    // As a real turn does: aborted, it ends its stream once it has saved.
    turnSignal.addEventListener("abort", () => controller.close())
    return turn
  })
  return {
    push: (chunk: ChatUIMessageChunk) => controller.enqueue(chunk),
    end: () => controller.close(),
    fail: (message: string) => {
      failure = () => ({ message })
      controller.close()
    },
    get signal() {
      return signal
    },
  }
}

function connect() {
  const received: ChatPortResponse[] = []
  let onMessage!: (message: unknown) => void
  let onDisconnect!: () => void
  const port = {
    name: "chat",
    postMessage: (message: ChatPortResponse) => received.push(structuredClone(message)),
    onMessage: { addListener: (listener: typeof onMessage) => (onMessage = listener) },
    onDisconnect: { addListener: (listener: typeof onDisconnect) => (onDisconnect = listener) },
  }
  handleChatPort(port as never)
  return {
    received,
    send: (message: unknown) => onMessage(message),
    disconnect: () => onDisconnect(),
  }
}

const text = (delta: string): ChatUIMessageChunk => ({ type: "text-delta", id: "t1", delta })
const send = (chatId: string): ChatSendRequest => ({
  type: "send",
  chatId,
  tabId: 1,
  trigger: "continue",
})
const settle = async () => {
  for (let index = 0; index < 20; index++) await Promise.resolve()
}

let chat = 0
/** Each test its own conversation: a turn that ended stays attachable for a while. */
const nextChatId = () => `chat-${++chat}`

beforeEach(() => {
  vi.useFakeTimers()
  mocks.startChatTurn.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  setChatBackgroundReady(async () => {})
})

describe("a Chat turn's port", () => {
  it("starts a turn only once the background has its config and language", async () => {
    let ready!: () => void
    setChatBackgroundReady(
      () =>
        new Promise<void>((resolve) => {
          ready = resolve
        }),
    )
    const turn = controlledTurn()
    const panel = connect()
    panel.send(send(nextChatId()))
    await settle()
    expect(mocks.startChatTurn).not.toHaveBeenCalled()

    ready()
    await settle()
    expect(mocks.startChatTurn).toHaveBeenCalledOnce()
    turn.end()
    await settle()
    expect(panel.received).toEqual([{ type: "end" }])
  })

  it("streams the turn to the panel that asked for it, then says it is over", async () => {
    const chatId = nextChatId()
    const turn = controlledTurn()
    const panel = connect()
    panel.send(send(chatId))
    await settle()
    turn.push(text("The goliath"))
    turn.push(text(" frog."))
    turn.end()
    await settle()

    expect(panel.received).toEqual([
      { type: "chunk", chunk: text("The goliath") },
      { type: "chunk", chunk: text(" frog.") },
      { type: "end" },
    ])
  })

  it("reports a failed turn once, after everything it streamed", async () => {
    const chatId = nextChatId()
    const turn = controlledTurn()
    const panel = connect()
    panel.send(send(chatId))
    await settle()
    turn.push(text("The"))
    turn.fail("Rate limit reached")
    await settle()

    expect(panel.received).toEqual([
      { type: "chunk", chunk: text("The") },
      { type: "error", error: { message: "Rate limit reached" } },
    ])
  })

  it("reports a turn that could not start", async () => {
    mocks.startChatTurn.mockRejectedValueOnce(new Error("The database is closed"))
    const panel = connect()
    panel.send(send(nextChatId()))
    await settle()
    expect(panel.received).toEqual([
      { type: "error", error: expect.objectContaining({ message: "The database is closed" }) },
    ])
  })

  // Edge loads the panel anew on every tab switch: the turn must not notice.
  it("goes on when the panel goes away, and replays to the panel that comes back", async () => {
    const chatId = nextChatId()
    const turn = controlledTurn()
    const first = connect()
    first.send(send(chatId))
    await settle()
    turn.push(text("The goliath"))
    await settle()
    first.disconnect()
    expect(turn.signal.aborted).toBe(false)

    turn.push(text(" frog"))
    await settle()
    const second = connect()
    second.send({ type: "reconnect", chatId })
    turn.push(text("."))
    turn.end()
    await settle()

    expect(first.received).toEqual([{ type: "chunk", chunk: text("The goliath") }])
    expect(second.received).toEqual([
      { type: "chunk", chunk: text("The goliath") },
      { type: "chunk", chunk: text(" frog") },
      { type: "chunk", chunk: text(".") },
      { type: "end" },
    ])
  })

  it("replays a turn that just ended, end included, and forgets it after a while", async () => {
    const chatId = nextChatId()
    const turn = controlledTurn()
    connect().send(send(chatId))
    await settle()
    turn.push(text("Done."))
    turn.end()
    await settle()

    const late = connect()
    late.send({ type: "reconnect", chatId })
    expect(late.received).toEqual([{ type: "chunk", chunk: text("Done.") }, { type: "end" }])

    await vi.advanceTimersByTimeAsync(10_000)
    const later = connect()
    later.send({ type: "reconnect", chatId })
    expect(later.received).toEqual([{ type: "idle" }])
  })

  it("answers idle when nothing runs for the conversation", () => {
    const panel = connect()
    panel.send({ type: "reconnect", chatId: nextChatId() })
    expect(panel.received).toEqual([{ type: "idle" }])
  })

  it("stops a turn only when asked to", async () => {
    const chatId = nextChatId()
    const turn = controlledTurn()
    const panel = connect()
    panel.send(send(chatId))
    await settle()
    turn.push(text("The"))
    await settle()

    await stopChatRun(chatId)
    expect(turn.signal.aborted).toBe(true)
    expect(panel.received.at(-1)).toEqual({ type: "end" })
  })

  it("runs one turn at a time for a conversation: a new one stops the one running and waits for it", async () => {
    const chatId = nextChatId()
    const first = controlledTurn()
    const panel = connect()
    panel.send(send(chatId))
    await settle()
    first.push(text("old"))
    await settle()

    const second = controlledTurn()
    panel.send(send(chatId))
    await settle()
    expect(first.signal.aborted).toBe(true)
    expect(mocks.startChatTurn).toHaveBeenCalledTimes(2)
    second.push(text("new"))
    second.end()
    await settle()

    // The panel reads the new turn from its start, and nothing more of the old one.
    expect(panel.received).toEqual([
      { type: "chunk", chunk: text("old") },
      { type: "chunk", chunk: text("new") },
      { type: "end" },
    ])
  })

  it("ignores pings", async () => {
    const panel = connect()
    panel.send({ type: "ping" })
    await settle()
    expect(panel.received).toEqual([])
    expect(mocks.startChatTurn).not.toHaveBeenCalled()
  })
})
