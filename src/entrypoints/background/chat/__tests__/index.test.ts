import type { ChatActionSubject } from "@/utils/chat/types"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { chatActionKey } from "@/utils/chat/current-conversation"
import { setupChatMessageHandlers } from "../index"

type Handler = (message: { data: { chatId: string } }) => Promise<unknown>

const mocks = vi.hoisted(() => ({
  onMessage: vi.fn<(name: string, handler: Handler) => void>(),
  readConversation: vi.fn<(id: string) => Promise<unknown>>(),
  readSettledConversation: vi.fn<(id: string) => Promise<unknown>>(),
  isChatRunning: vi.fn<(chatId: string) => boolean>(),
}))

vi.mock("@/utils/message", () => ({ onMessage: mocks.onMessage }))
vi.mock("@/utils/chat/store", () => ({
  readConversation: mocks.readConversation,
  listConversations: vi.fn<() => Promise<unknown[]>>(),
  deleteConversation: vi.fn<() => Promise<void>>(),
}))
vi.mock("../runs", () => ({
  handleChatPort: vi.fn<() => void>(),
  isChatRunning: mocks.isChatRunning,
  setChatBackgroundReady: vi.fn<() => void>(),
  stopChatRun: vi.fn<() => Promise<void>>(),
}))
vi.mock("../turn", () => ({ readSettledConversation: mocks.readSettledConversation }))

const RECORD = { id: "chat-1", title: "Frogs", createdAt: 1, updatedAt: 2, messages: [] }

function handlerOf(name: string): Handler {
  const registration = mocks.onMessage.mock.calls.find(([registered]) => registered === name)
  if (!registration) throw new Error(`No handler for ${name}`)
  return registration[1]
}

describe("chatLoad", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isChatRunning.mockReturnValue(false)
    mocks.readConversation.mockResolvedValue(RECORD)
    mocks.readSettledConversation.mockResolvedValue(RECORD)
  })

  // The panel's chatLoad can be the message that starts the background, after the browser
  // stopped it in the middle of a turn. Ended then, the turn's error was kept as "".
  it("ends a turn the browser cut short only once the background is ready", async () => {
    let becomeReady = () => {}
    const ready = new Promise<void>((resolve) => {
      becomeReady = resolve
    })
    setupChatMessageHandlers(() => ready)

    const loaded = handlerOf("chatLoad")({ data: { chatId: "chat-1" } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.readSettledConversation).not.toHaveBeenCalled()

    becomeReady()
    await expect(loaded).resolves.toEqual({ id: "chat-1", messages: [] })
    expect(mocks.readSettledConversation).toHaveBeenCalledWith("chat-1")
    expect(mocks.readConversation).not.toHaveBeenCalled()
  })

  it("reads a conversation whose turn is running as it is", async () => {
    mocks.isChatRunning.mockReturnValue(true)
    setupChatMessageHandlers(async () => {})

    await expect(handlerOf("chatLoad")({ data: { chatId: "chat-1" } })).resolves.toEqual({
      id: "chat-1",
      messages: [],
    })
    expect(mocks.readConversation).toHaveBeenCalledWith("chat-1")
    expect(mocks.readSettledConversation).not.toHaveBeenCalled()
  })

  it("gives a conversation opened for an AI action that action, until it has a message", async () => {
    fakeBrowser.reset()
    const action: ChatActionSubject = {
      kind: "change",
      actionId: "explain",
      name: "Explain",
      icon: "tabler:star",
    }
    await storage.setItem(chatActionKey("chat-1"), action)
    setupChatMessageHandlers(async () => {})
    const load = async () => await handlerOf("chatLoad")({ data: { chatId: "chat-1" } })

    mocks.readSettledConversation.mockResolvedValue(undefined)
    await expect(load()).resolves.toEqual({ id: "chat-1", messages: [], action })

    mocks.readSettledConversation.mockResolvedValue(RECORD)
    await expect(load()).resolves.toEqual({ id: "chat-1", messages: [] })
  })

  it("answers with nothing for a conversation that is not kept", async () => {
    mocks.readSettledConversation.mockResolvedValue(undefined)
    setupChatMessageHandlers(async () => {})

    await expect(handlerOf("chatLoad")({ data: { chatId: "gone" } })).resolves.toBeNull()
  })
})
