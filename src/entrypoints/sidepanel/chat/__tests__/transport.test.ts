import type { ChatPortResponse, ChatUIMessage, ChatUIMessageChunk } from "@/utils/chat/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { CHAT_PORT_NAME } from "@/utils/chat/types"
import { ChatTurnError, portChatTransport } from "../transport"

/** The background's end of the port the transport opened last. */
function fakeBackground() {
  let onMessage!: (message: ChatPortResponse) => void
  let onDisconnect!: () => void
  const posted: unknown[] = []
  const port = {
    postMessage: vi.fn<(message: unknown) => void>((message) => posted.push(message)),
    disconnect: vi.fn<() => void>(),
    onMessage: { addListener: (listener: typeof onMessage) => (onMessage = listener) },
    onDisconnect: { addListener: (listener: typeof onDisconnect) => (onDisconnect = listener) },
  }
  const connect = vi.spyOn(browser.runtime, "connect").mockReturnValue(port as never)
  return {
    connect,
    port,
    posted,
    say: (message: ChatPortResponse) => onMessage(message),
    drop: () => onDisconnect(),
  }
}

const text = (delta: string): ChatUIMessageChunk => ({ type: "text-delta", id: "t1", delta })

const userMessage = (words: string): ChatUIMessage => ({
  id: "user-1",
  role: "user",
  parts: [{ type: "text", text: words }],
})

const answer: ChatUIMessage = {
  id: "assistant-1",
  role: "assistant",
  parts: [{ type: "text", text: "The goliath frog." }],
}

async function readAll(stream: ReadableStream<unknown>) {
  const chunks: unknown[] = []
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return chunks
    chunks.push(value)
  }
}

const sendOptions = {
  chatId: "chat-1",
  messageId: undefined,
  abortSignal: undefined,
} as const

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("sending a message", () => {
  it("sends only the new message and the tab it is about: the conversation is the background's", async () => {
    const background = fakeBackground()
    const stream = await portChatTransport.sendMessages({
      ...sendOptions,
      trigger: "submit-message",
      messages: [userMessage("An old question"), answer, userMessage("Which frog is the largest?")],
      metadata: { tabId: 7 },
    })

    expect(background.connect).toHaveBeenCalledWith({ name: CHAT_PORT_NAME })
    expect(background.posted).toEqual([
      {
        type: "send",
        chatId: "chat-1",
        tabId: 7,
        trigger: "submit-message",
        message: userMessage("Which frog is the largest?"),
      },
    ])

    background.say({ type: "chunk", chunk: text("The goliath") })
    background.say({ type: "chunk", chunk: text(" frog.") })
    background.say({ type: "end" })
    expect(await readAll(stream)).toEqual([text("The goliath"), text(" frog.")])
    expect(background.port.disconnect).toHaveBeenCalledOnce()
  })

  it("leaves the tab out when the page was taken off the message", async () => {
    const background = fakeBackground()
    await portChatTransport.sendMessages({
      ...sendOptions,
      trigger: "submit-message",
      messages: [userMessage("What did I save last week?")],
      metadata: { tabId: null },
    })
    expect(background.posted[0]).toMatchObject({ tabId: null })
  })

  // The background kept the tab the question was sent from: the panel may be
  // beside another one by now.
  it("asks for the last answer again without sending a message or a tab", async () => {
    const background = fakeBackground()
    await portChatTransport.sendMessages({
      ...sendOptions,
      trigger: "regenerate-message",
      messages: [userMessage("Which frog is the largest?")],
      metadata: undefined,
    })
    expect(background.posted).toEqual([
      { type: "send", chatId: "chat-1", trigger: "regenerate-message" },
    ])
  })

  it("gives the turn's failure to the chat as it came, with what the user can do", async () => {
    const background = fakeBackground()
    const stream = await portChatTransport.sendMessages({
      ...sendOptions,
      trigger: "submit-message",
      messages: [userMessage("Which frog is the largest?")],
      metadata: { tabId: 7 },
    })
    const failure = {
      message: "You have used this month's Built-in AI.",
      action: { label: "Upgrade", url: "https://readfrog.app/pricing" },
    }
    background.say({ type: "chunk", chunk: text("The") })
    background.say({ type: "error", error: failure })

    const error = await readAll(stream).then(
      () => undefined,
      (thrown: unknown) => thrown,
    )
    expect(error).toBeInstanceOf(ChatTurnError)
    expect((error as ChatTurnError).payload).toEqual(failure)
  })

  it("says the turn was cut off when the background goes away", async () => {
    const background = fakeBackground()
    const stream = await portChatTransport.sendMessages({
      ...sendOptions,
      trigger: "submit-message",
      messages: [userMessage("Which frog is the largest?")],
      metadata: { tabId: 7 },
    })
    background.drop()

    const error = await readAll(stream).then(
      () => undefined,
      (thrown: unknown) => thrown,
    )
    expect((error as ChatTurnError).payload).toEqual({
      message: "sidePanel.chat.errors.disconnected",
      reason: "network",
    })
  })

  // `useChat` aborts on more than the stop button (its view being taken down,
  // for one): the turn is the background's to stop, on `chatStop`.
  it("only stops reading when the chat aborts: nothing tells the background to stop", async () => {
    const background = fakeBackground()
    const abort = new AbortController()
    const stream = await portChatTransport.sendMessages({
      ...sendOptions,
      trigger: "submit-message",
      messages: [userMessage("Which frog is the largest?")],
      metadata: { tabId: 7 },
      abortSignal: abort.signal,
    })
    background.say({ type: "chunk", chunk: text("The") })
    abort.abort()

    expect(await readAll(stream)).toEqual([text("The")])
    expect(background.port.disconnect).toHaveBeenCalledOnce()
    expect(background.posted).toHaveLength(1)
    // Late words from the turn that runs on are not an error.
    expect(() => background.say({ type: "chunk", chunk: text(" goliath") })).not.toThrow()
  })

  it("keeps the service worker awake while the turn runs, and stops once it is over", async () => {
    const background = fakeBackground()
    await portChatTransport.sendMessages({
      ...sendOptions,
      trigger: "submit-message",
      messages: [userMessage("Which frog is the largest?")],
      metadata: { tabId: 7 },
    })
    await vi.advanceTimersByTimeAsync(45_000)
    expect(
      background.posted.filter((message) => (message as { type: string }).type === "ping"),
    ).toHaveLength(2)

    background.say({ type: "end" })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(
      background.posted.filter((message) => (message as { type: string }).type === "ping"),
    ).toHaveLength(2)
  })
})

describe("coming back to a conversation", () => {
  const reconnectOptions = { chatId: "chat-1" } as const

  it("attaches to the turn still running, read from its first part", async () => {
    const background = fakeBackground()
    const attached = portChatTransport.reconnectToStream({
      ...reconnectOptions,
      metadata: { tabId: 7 },
    })
    expect(background.posted).toEqual([{ type: "reconnect", chatId: "chat-1" }])

    background.say({ type: "chunk", chunk: text("The goliath") })
    const stream = await attached
    background.say({ type: "end" })
    expect(await readAll(stream!)).toEqual([text("The goliath")])
    expect(portChatTransport.resumeStreamIsReplay).toBe(true)
  })

  it("has nothing to attach to when no turn runs", async () => {
    const background = fakeBackground()
    const attached = portChatTransport.reconnectToStream({
      ...reconnectOptions,
      metadata: undefined,
    })
    background.say({ type: "idle" })
    expect(await attached).toBeNull()
    expect(background.port.disconnect).toHaveBeenCalledOnce()
  })

  it("goes on with a turn that failed, when the user retries", async () => {
    const background = fakeBackground()
    const stream = await portChatTransport.reconnectToStream({
      ...reconnectOptions,
      metadata: { continueTurn: true },
    })
    expect(background.posted).toEqual([{ type: "send", chatId: "chat-1", trigger: "continue" }])
    expect(stream).not.toBeNull()
  })

  it("goes on without the images when the user asks to", async () => {
    const background = fakeBackground()
    await portChatTransport.reconnectToStream({
      ...reconnectOptions,
      metadata: { continueTurn: true, dropImages: true },
    })
    expect(background.posted).toEqual([
      { type: "send", chatId: "chat-1", trigger: "continue", dropImages: true },
    ])
  })

  it("goes on with a turn that waits, as the user answered its calls", async () => {
    const background = fakeBackground()
    const decisions = [{ approvalId: "ap_1", approved: false }]
    const stream = await portChatTransport.reconnectToStream({
      ...reconnectOptions,
      metadata: { decisions },
    })
    expect(background.posted).toEqual([
      { type: "send", chatId: "chat-1", trigger: "decide", decisions },
    ])
    expect(stream).not.toBeNull()
  })
})
