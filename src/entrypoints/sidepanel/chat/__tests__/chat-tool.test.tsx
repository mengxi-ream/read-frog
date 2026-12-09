// @vitest-environment jsdom

import type { UIMessageChunk } from "ai"
import type { ChatConversationSnapshot, ChatUIMessage } from "@/utils/chat/types"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatTool } from "../chat-tool"
import { ChatTurnError } from "../transport"

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(type: string, data: unknown) => Promise<unknown>>(),
  reconnect: vi.fn<(options: { metadata?: unknown }) => Promise<ReadableStream<never> | null>>(),
  sendTurn:
    vi.fn<(options: { messages: ChatUIMessage[] }) => Promise<ReadableStream<UIMessageChunk>>>(),
  snapshot: null as unknown,
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))

// The background's end of a turn: asked to attach or to go on, it has nothing running.
vi.mock("../transport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../transport")>()),
  portChatTransport: {
    resumeStreamIsReplay: true,
    sendMessages: mocks.sendTurn,
    reconnectToStream: mocks.reconnect,
  },
}))

vi.mock("../use-conversation", () => ({
  useCurrentConversation: () => ({ chatId: "chat-1", open: () => {}, startNew: () => {} }),
  useConversationSnapshot: () => mocks.snapshot,
}))

vi.mock("../use-active-page", () => ({
  useActivePage: () => null,
  usePageSelection: () => "",
}))

// The message box, as one button that sends a message.
vi.mock("../chat-composer", () => ({
  ChatComposer: ({ onSend }: { onSend: (text: string) => void }) => (
    <button type="button" onClick={() => onSend("How heavy is it?")}>
      send
    </button>
  ),
}))
vi.mock("../chat-history", () => ({ ChatHistory: () => null }))
vi.mock("../../components/tool-header", () => ({ SidePanelToolHeader: () => null }))

const failed: ChatConversationSnapshot = {
  id: "chat-1",
  messages: [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Which frog is the largest?" }] },
  ],
  lastError: { message: "Rate limit reached" },
}

/** How often the background was asked to go on with the turn. */
const continued = () =>
  mocks.reconnect.mock.calls.filter(
    ([options]) => (options.metadata as { continueTurn?: boolean } | undefined)?.continueTurn,
  )

beforeEach(() => {
  mocks.sendMessage.mockReset()
  mocks.reconnect.mockReset().mockResolvedValue(null)
  mocks.sendTurn
    .mockReset()
    .mockImplementation(
      async () => new ReadableStream<UIMessageChunk>({ start: (controller) => controller.close() }),
    )
  mocks.snapshot = failed
})

describe("trying a failed turn again", () => {
  // Asked twice, the background stops the first turn for the second. After a
  // turn that failed on tool results, that stop ends the answer and the second
  // has nothing left to answer.
  it("asks for the turn once, however often the button is clicked before it shows as running", async () => {
    const loads: ((snapshot: ChatConversationSnapshot) => void)[] = []
    mocks.sendMessage.mockImplementation(
      (type) =>
        new Promise((resolve) => {
          if (type === "chatLoad") loads.push(resolve)
        }),
    )
    render(<ChatTool windowId={1} shown />)

    const retry = await screen.findByRole("button", { name: "sidePanel.chat.retry" })
    fireEvent.click(retry)
    fireEvent.click(retry)
    await act(async () => {
      for (const load of loads) load(failed)
    })

    await waitFor(() => expect(continued()).toHaveLength(1))
    expect(loads).toHaveLength(1)
  })

  it("can be asked for again once the turn has failed again", async () => {
    mocks.sendMessage.mockResolvedValue(failed)
    mocks.reconnect.mockImplementation(async ({ metadata }) =>
      (metadata as { continueTurn?: boolean } | undefined)?.continueTurn
        ? new ReadableStream<never>({
            start(controller) {
              controller.error(new ChatTurnError({ message: "Rate limit reached again" }))
            },
          })
        : null,
    )
    render(<ChatTool windowId={1} shown />)

    fireEvent.click(await screen.findByRole("button", { name: "sidePanel.chat.retry" }))
    await screen.findByText("Rate limit reached again")
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.retry" }))
    await waitFor(() => expect(continued()).toHaveLength(2))
  })
})

describe("a new message after a turn that failed", () => {
  // The panel still shows what the failed step had written. The background
  // dropped it, so the model never had it.
  it("is sent after the conversation as the background kept it", async () => {
    const question = failed.messages[0]!
    mocks.snapshot = {
      ...failed,
      messages: [
        question,
        {
          id: "a1",
          role: "assistant",
          parts: [{ type: "text", text: "The three largest frogs are: 1. Goliath frog, 2." }],
        },
      ],
    }
    mocks.sendMessage.mockImplementation(async (type) => (type === "chatLoad" ? failed : undefined))
    render(<ChatTool windowId={1} shown />)
    expect(await screen.findByText(/Goliath frog/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "send" }))

    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledTimes(1))
    const sent = mocks.sendTurn.mock.calls[0]![0].messages
    expect(sent.map(({ role }) => role)).toEqual(["user", "user"])
    expect(screen.queryByText(/Goliath frog/)).not.toBeInTheDocument()
  })

  it("is sent after what the background kept of a turn the panel watched fail", async () => {
    const asked: ChatUIMessage = {
      id: "u2",
      role: "user",
      parts: [{ type: "text", text: "How heavy is it?" }],
    }
    mocks.snapshot = { ...failed, lastError: null }
    mocks.sendMessage.mockImplementation(async (type) =>
      type === "chatLoad" ? { ...failed, messages: [...failed.messages, asked] } : undefined,
    )
    // One part a read: an error at once would take the parts not yet read with it.
    const parts: UIMessageChunk[] = [
      { type: "start" },
      { type: "start-step" },
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: "Up to 3.3 kilograms, which" },
    ]
    mocks.sendTurn.mockImplementationOnce(
      async () =>
        new ReadableStream<UIMessageChunk>({
          pull(controller) {
            const part = parts.shift()
            if (part) controller.enqueue(part)
            else controller.error(new ChatTurnError({ message: "Rate limit reached" }))
          },
        }),
    )
    render(<ChatTool windowId={1} shown />)

    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    expect(await screen.findByText(/Up to 3\.3 kilograms/)).toBeInTheDocument()
    await screen.findByText("Rate limit reached")

    fireEvent.click(screen.getByRole("button", { name: "send" }))

    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledTimes(2))
    const sent = mocks.sendTurn.mock.calls[1]![0].messages
    expect(sent.map(({ role }) => role)).toEqual(["user", "user", "user"])
    expect(screen.queryByText(/Up to 3\.3 kilograms/)).not.toBeInTheDocument()
    expect(screen.queryByText("Rate limit reached")).not.toBeInTheDocument()
  })

  it("is sent as it is when nothing failed before it", async () => {
    mocks.snapshot = { ...failed, lastError: null }
    render(<ChatTool windowId={1} shown />)

    fireEvent.click(await screen.findByRole("button", { name: "send" }))

    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledTimes(1))
    expect(mocks.sendMessage).not.toHaveBeenCalled()
  })
})

describe("an answer written again after earlier messages were summarized", () => {
  const SUMMARIZED = "sidePanel.chat.compaction.summarized"
  const question = failed.messages[0]!
  const line = {
    type: "data-compaction",
    id: "compaction-0",
    data: { state: "done", kind: "summary", summary: "SUMMARY OF TURNS" },
  } as const
  /** The new answer as the background streams it: the line it kept, then the answer. */
  const newAnswer: UIMessageChunk[] = [
    { type: "start", messageId: "a2" },
    line,
    { type: "start-step" },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: "It is the goliath frog." },
    { type: "text-end", id: "t1" },
    { type: "finish-step" },
    { type: "finish" },
  ]
  const streamOf = (chunks: UIMessageChunk[]) =>
    new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      },
    })

  // The panel takes the line down with the answer it was in.
  it("shows the line again above the new answer", async () => {
    mocks.snapshot = {
      id: "chat-1",
      lastError: null,
      messages: [
        question,
        {
          id: "a1",
          role: "assistant",
          parts: [line, { type: "step-start" }, { type: "text", text: "Probably a toad." }],
        },
      ],
    } satisfies ChatConversationSnapshot
    mocks.sendTurn.mockImplementationOnce(async () => streamOf(newAnswer))
    render(<ChatTool windowId={1} shown />)
    expect(await screen.findByText(SUMMARIZED)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "action.regenerate" }))

    expect(await screen.findByText("It is the goliath frog.")).toBeInTheDocument()
    expect(screen.queryByText("Probably a toad.")).not.toBeInTheDocument()
    expect(screen.getAllByText(SUMMARIZED)).toHaveLength(1)
    expect(mocks.sendTurn.mock.calls[0]![0]).toMatchObject({ trigger: "regenerate-message" })
  })

  // The background saved the line as the beginning of the new answer, and
  // replays that answer under the same id to a panel that comes back.
  it("shows the line once in a panel that was loaded anew while the answer was written", async () => {
    mocks.snapshot = {
      id: "chat-1",
      lastError: null,
      messages: [question, { id: "a2", role: "assistant", parts: [line] }],
    } satisfies ChatConversationSnapshot
    mocks.reconnect.mockImplementationOnce(async () => streamOf(newAnswer) as never)
    render(<ChatTool windowId={1} shown />)

    expect(await screen.findByText("It is the goliath frog.")).toBeInTheDocument()
    expect(screen.getAllByText(SUMMARIZED)).toHaveLength(1)
  })
})
