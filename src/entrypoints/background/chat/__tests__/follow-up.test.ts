import type { ChatConversationRecord } from "@/utils/chat/store"
import type { ChatFollowUpRequest, ChatSendRequest } from "@/utils/chat/types"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { startChatFollowUp } from "../follow-up"

const mocks = vi.hoisted(() => ({
  calls: [] as string[],
  writeConversation: vi.fn<(record: ChatConversationRecord) => Promise<void>>(),
  startChatRunInBackground: vi.fn<(request: ChatSendRequest) => Promise<void>>(),
}))

vi.mock("@/utils/chat/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/chat/store")>()),
  writeConversation: mocks.writeConversation,
}))
vi.mock("../runs", () => ({ startChatRunInBackground: mocks.startChatRunInBackground }))

const card = {
  source: { kind: "action", actionId: "dictionary" },
  name: "Dictionary",
  icon: "tabler:book",
  targetCode: "zh-Hans",
  selection: "  consolidates ",
  answer: { Term: "consolidate", Definition: "巩固" },
  provider: "DeepSeek",
} satisfies ChatFollowUpRequest["card"]

const tab = { id: 7, title: "Sleep and memory", url: "https://example.com/sleep" }

beforeEach(() => {
  mocks.calls.length = 0
  mocks.writeConversation.mockReset().mockImplementation(async () => {
    mocks.calls.push("write")
  })
  mocks.startChatRunInBackground.mockReset().mockImplementation(async () => {
    mocks.calls.push("start")
  })
})

describe("a question asked under a selection card", () => {
  it("opens a new conversation with the card, then asks the question about the tab's page", async () => {
    const chatId = await startChatFollowUp({ question: " What does it mean here? ", card }, tab)

    expect(mocks.calls).toEqual(["write", "start"])
    const record = mocks.writeConversation.mock.calls[0]![0]
    expect(record).toMatchObject({ id: chatId, title: "" })
    expect(record.messages).toEqual([
      {
        id: expect.any(String),
        role: "user",
        metadata: { tabId: 7 },
        parts: [
          { type: "data-selection", data: { text: "consolidates" } },
          {
            type: "data-cardRun",
            data: {
              source: card.source,
              name: "Dictionary",
              icon: "tabler:book",
              targetCode: "zh-Hans",
            },
          },
        ],
      },
      {
        id: expect.any(String),
        role: "assistant",
        metadata: { turn: { status: "done" } },
        parts: [
          {
            type: "data-card",
            data: {
              source: card.source,
              name: "Dictionary",
              icon: "tabler:book",
              targetCode: "zh-Hans",
              selection: "consolidates",
              answer: card.answer,
              provider: "DeepSeek",
            },
          },
        ],
      },
    ])
    expect(mocks.startChatRunInBackground).toHaveBeenCalledWith({
      type: "send",
      chatId,
      trigger: "submit-message",
      tabId: 7,
      message: {
        id: expect.any(String),
        role: "user",
        parts: [
          { type: "text", text: "What does it mean here?" },
          {
            type: "data-page",
            data: { title: "Sleep and memory", url: "https://example.com/sleep" },
          },
        ],
      },
    })
  })

  it("keeps the paragraph an action is tried in, and the look the card had", async () => {
    const design = {
      outputSchema: [{ id: "t", name: "Term", type: "string" as const, description: "" }],
      layout: "<b>{{ value.Term }}</b>",
    }
    const withDesign = { ...card, paragraph: "It consolidates memory.", design }
    await startChatFollowUp({ question: "Shorter, please.", card: withDesign }, tab)

    const [asked, answered] = mocks.writeConversation.mock.calls[0]![0].messages
    expect(asked!.parts[0]).toEqual({
      type: "data-selection",
      data: { text: "consolidates", paragraph: "It consolidates memory." },
    })
    expect(answered!.parts[0]).toMatchObject({ type: "data-card", data: { design } })
  })

  it("starts a new conversation every time", async () => {
    const first = await startChatFollowUp({ question: "Why?", card }, tab)
    const second = await startChatFollowUp({ question: "Why?", card }, tab)

    expect(first).not.toBe(second)
  })

  it("sends the selection with the question when the card has no answer to start from", async () => {
    await startChatFollowUp({ question: "Why?", card: { ...card, answer: null } }, tab)

    expect(mocks.writeConversation.mock.calls[0]![0].messages).toEqual([])
    expect(mocks.startChatRunInBackground.mock.calls[0]![0]).toMatchObject({
      message: {
        parts: [
          { type: "text", text: "Why?" },
          { type: "data-page", data: { title: tab.title, url: tab.url } },
          { type: "data-selection", data: { text: "consolidates" } },
        ],
      },
    })
  })

  it("leaves out a page Chat can't read, and the tab with it", async () => {
    await startChatFollowUp(
      { question: "Why?", card },
      { id: 7, title: "Extensions", url: "chrome://extensions/" },
    )

    expect(mocks.writeConversation.mock.calls[0]![0].messages[0]?.metadata).toEqual({
      tabId: null,
    })
    expect(mocks.startChatRunInBackground.mock.calls[0]![0]).toMatchObject({
      tabId: null,
      message: { parts: [{ type: "text", text: "Why?" }] },
    })
  })

  it("asks a page's own question, which has no card, first in its conversation", async () => {
    await startChatFollowUp({ question: "Why is it B?" }, tab)

    expect(mocks.writeConversation.mock.calls[0]![0].messages).toEqual([])
    expect(mocks.startChatRunInBackground.mock.calls[0]![0]).toMatchObject({
      tabId: 7,
      message: {
        parts: [
          { type: "text", text: "Why is it B?" },
          { type: "data-page", data: { title: tab.title, url: tab.url } },
        ],
      },
    })
  })
})
