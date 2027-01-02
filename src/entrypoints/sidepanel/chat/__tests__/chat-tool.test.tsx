// @vitest-environment jsdom

import type { UIMessageChunk } from "ai"
import type { PanelTarget } from "../../host/types"
import type {
  ChatActionSubject,
  ChatConversationSnapshot,
  ChatFailureKind,
  ChatTurnState,
  ChatUIMessage,
  PageHighlight,
} from "@/utils/chat/types"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatTool } from "../chat-tool"
import { ChatTurnError } from "../transport"

/** The browser's own panel, in window 1. */
const target: PanelTarget = { kind: "window", windowId: 1 }

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(type: string, data: unknown) => Promise<unknown>>(),
  reconnect:
    vi.fn<(options: { metadata?: unknown }) => Promise<ReadableStream<UIMessageChunk> | null>>(),
  sendTurn:
    vi.fn<(options: { messages: ChatUIMessage[] }) => Promise<ReadableStream<UIMessageChunk>>>(),
  startNew: vi.fn<() => void>(),
  snapshot: null as unknown,
  questions: 0,
  page: null as { tabId: number; title: string; url: string } | null,
  pageState: { readable: true, selection: "", highlights: [] as PageHighlight[] },
  session: null as { user: { id: string } } | null,
  /** Each write of Chat's settings, as the update it was given. */
  writeChat: vi.fn<(update: unknown) => Promise<void>>(async () => {}),
  saveChatImages: vi.fn<(chatId: string, images: unknown[]) => Promise<void>>(async () => {}),
}))

// Chat's settings, as the panel writes them.
vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  const { DEFAULT_CONFIG } = await import("@/utils/constants/config")
  return {
    configFieldsAtomMap: {
      chat: atom(null, async (_get, _set, update: unknown) => await mocks.writeChat(update)),
      language: atom(DEFAULT_CONFIG.language),
      selectionToolbar: atom(DEFAULT_CONFIG.selectionToolbar),
    },
  }
})

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))

vi.mock("@/utils/chat/image-store", () => ({
  saveChatImages: mocks.saveChatImages,
  readChatImages: async () => new Map(),
}))

// Images are prepared at once, as a canvas would make them.
vi.mock("../prepare-image", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../prepare-image")>()),
  prepareChatImage: async () => ({
    data: new Uint8Array([1, 2, 3]),
    mediaType: "image/webp",
    width: 800,
    height: 600,
  }),
}))

// Chat is on a model that reads images.
vi.mock("../use-composer-images", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../use-composer-images")>()),
  useChatImageInput: () => ({
    allowance: { bytes: 4 * 1024 * 1024, tokens: 40_000, family: "claude" },
    settingsProviderId: "p1",
  }),
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))

// The background's end of a turn.
vi.mock("../transport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../transport")>()),
  portChatTransport: {
    resumeStreamIsReplay: true,
    sendMessages: mocks.sendTurn,
    reconnectToStream: mocks.reconnect,
  },
}))

vi.mock("../../host/hooks", () => ({
  useCurrentConversation: () => ({ chatId: "chat-1", open: () => {}, startNew: mocks.startNew }),
  useActivePage: () => mocks.page,
}))

vi.mock("../use-conversation", () => ({
  useConversationSnapshot: () => mocks.snapshot,
}))

vi.mock("../use-active-page", () => ({
  usePageState: () => mocks.pageState,
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: { useSession: () => ({ data: mocks.session }) },
}))

// The message box, as the one button it has at a time (send a message, or
// stop the answer) and the list of the highlights the message would go with.
// Beside it, a button that attaches a screenshot, and what became of the
// images attached.
vi.mock("../chat-composer", () => ({
  ChatComposer: ({
    busy,
    onSend,
    onStop,
    highlights,
    onDismissHighlights,
    onLeaveOutHighlight,
    onImages,
    images,
  }: {
    busy: boolean
    onSend: (text: string) => void
    onStop: () => void
    highlights: PageHighlight[]
    onDismissHighlights: () => void
    onLeaveOutHighlight: (id: string) => void
    onImages: (files: File[]) => void
    images: { images: { state: string }[] }
  }) => (
    <>
      {busy ? (
        <button type="button" onClick={onStop}>
          stop
        </button>
      ) : (
        <button type="button" onClick={() => onSend(`Question ${(mocks.questions += 1)}`)}>
          send
        </button>
      )}
      <ul>
        {highlights.map(({ id, text }) => (
          <li key={id}>
            <button
              type="button"
              aria-label={`leave out ${text}`}
              onClick={() => onLeaveOutHighlight(id)}
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
      {highlights.length > 0 && (
        <button type="button" onClick={onDismissHighlights}>
          take the highlights off
        </button>
      )}
      <button
        type="button"
        onClick={() => onImages([new File(["x"], "shot.png", { type: "image/png" })])}
      >
        attach
      </button>
      <output aria-label="images">{images.images.map(({ state }) => state).join(",")}</output>
    </>
  ),
}))
vi.mock("../chat-history", () => ({ ChatHistory: () => null }))
// The review summary above the suggestions, tested on its own.
vi.mock("../review-summary", () => ({ ChatReviewSummary: () => null }))
vi.mock("../../components/tool-header", () => ({ SidePanelToolHeader: () => null }))

const RETRY = "sidePanel.chat.retry"

const question: ChatUIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Which frog is the largest?" }],
}

function answer(id: string, text: string, turn: ChatTurnState = { status: "done" }): ChatUIMessage {
  return {
    id,
    role: "assistant",
    metadata: { turn },
    parts: text ? [{ type: "step-start" }, { type: "text", text }] : [],
  }
}

function failed(message: string, kind: ChatFailureKind = "error"): ChatTurnState {
  return { status: "failed", kind, error: { message } }
}

const conversation = (...messages: ChatUIMessage[]): ChatConversationSnapshot => ({
  id: "chat-1",
  messages,
})

/** An answer as the background streams it. Without `turn` the stream is left open: the answer is being written. */
function turnStream(
  id: string,
  text: string,
  turn?: ChatTurnState,
): ReadableStream<UIMessageChunk> {
  const chunks: UIMessageChunk[] = [
    { type: "start", messageId: id, messageMetadata: { turn: { status: "running" } } },
    { type: "start-step" },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
  ]
  return new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      if (!turn) return
      controller.enqueue({ type: "finish", messageMetadata: { turn } })
      controller.close()
    },
  })
}

/** What the background answers when it is asked for the conversation as it kept it. */
function keeps(kept: ChatConversationSnapshot) {
  mocks.sendMessage.mockImplementation(async (type) => (type === "chatLoad" ? kept : undefined))
}

/** The background's answers to `type`, each given when the test says so. */
function held(type: string) {
  const answers: ((value?: unknown) => void)[] = []
  mocks.sendMessage.mockImplementation(async (asked) =>
    asked === type ? await new Promise((resolve) => answers.push(resolve)) : undefined,
  )
  return answers
}

/** How often the background was asked to go on with the turn. */
const continued = () =>
  mocks.reconnect.mock.calls.filter(
    ([options]) => (options.metadata as { continueTurn?: boolean } | undefined)?.continueTurn,
  )

/** The background, asked to go on with the turn, streams each of `streams` in turn; nothing runs otherwise. */
function goesOnWith(...streams: ReadableStream<UIMessageChunk>[]) {
  mocks.reconnect.mockImplementation(async ({ metadata }) =>
    (metadata as { continueTurn?: boolean } | undefined)?.continueTurn
      ? (streams.shift() ?? null)
      : null,
  )
}

beforeEach(() => {
  mocks.saveChatImages.mockClear()
  URL.createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:image")
  URL.revokeObjectURL = vi.fn<(url: string) => void>()
  mocks.sendMessage.mockReset().mockResolvedValue(undefined)
  mocks.reconnect.mockReset().mockResolvedValue(null)
  mocks.sendTurn.mockReset()
  mocks.startNew.mockReset()
  mocks.snapshot = conversation(question)
  mocks.questions = 0
  mocks.writeChat.mockClear()
  mocks.page = null
  mocks.pageState = { readable: true, selection: "", highlights: [] }
  mocks.session = null
})

describe("what an empty conversation offers to ask", () => {
  const video = {
    tabId: 7,
    title: "Goliath frogs",
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  }
  const suggestion = (key: string) => `sidePanel.chat.suggestions.${key}`
  const offered = () =>
    screen
      .queryAllByRole("button")
      .map((button) => button.textContent)
      .filter((text) => text?.startsWith("sidePanel.chat.suggestions."))

  beforeEach(() => {
    mocks.snapshot = conversation()
  })

  it("asks about the video on a video page, and sends what is picked with the page", async () => {
    mocks.page = video
    mocks.session = { user: { id: "u" } }
    mocks.sendTurn.mockImplementationOnce(async () => turnStream("a1", "A frog video."))
    render(<ChatTool target={target} shown />)

    await waitFor(() =>
      expect(offered()).toEqual([
        suggestion("summarizeVideo"),
        suggestion("videoWords"),
        suggestion("quizVideo"),
        suggestion("reviewNotes"),
      ]),
    )

    fireEvent.click(screen.getByRole("button", { name: suggestion("summarizeVideo") }))
    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalled())
    expect(mocks.sendTurn.mock.calls[0]![0].messages.at(-1)!.parts).toEqual([
      { type: "text", text: suggestion("summarizeVideo") },
      { type: "data-page", data: { title: video.title, url: video.url } },
    ])
  })

  it("offers to save the words annotated on the page, not the passages, and sends both with what is picked", async () => {
    mocks.page = { tabId: 7, title: "Frog song", url: "https://example.com/frogs" }
    mocks.pageState = {
      readable: true,
      selection: "",
      highlights: [
        { id: "h1", text: "croak", sentence: "Males croak at dusk." },
        { id: "h2", text: "Rain wakes them all at once in spring.", sentence: "" },
      ],
    }
    mocks.session = { user: { id: "u" } }
    mocks.sendTurn.mockImplementationOnce(async () => turnStream("a1", "Saved."))
    render(<ChatTool target={target} shown />)

    await waitFor(() =>
      expect(offered()).toEqual([
        suggestion("saveHighlightsOne"),
        suggestion("explainHighlightsOne"),
        suggestion("quizHighlightsOne"),
        suggestion("summarize"),
      ]),
    )

    fireEvent.click(screen.getByRole("button", { name: suggestion("saveHighlightsOne") }))
    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalled())
    expect(mocks.sendTurn.mock.calls[0]![0].messages.at(-1)!.parts).toEqual([
      { type: "text", text: suggestion("saveHighlightsOne") },
      { type: "data-page", data: { title: "Frog song", url: "https://example.com/frogs" } },
      {
        type: "data-highlights",
        data: {
          items: [
            { text: "croak", sentence: "Males croak at dusk." },
            { text: "Rain wakes them all at once in spring.", sentence: "" },
          ],
        },
      },
    ])
  })

  it("offers nothing about a page Chat cannot read, nor the user's notebooks signed out", async () => {
    mocks.page = { tabId: 7, title: "Read Frog", url: "https://chromewebstore.google.com/detail/x" }
    mocks.pageState = { readable: false, selection: "", highlights: [] }
    render(<ChatTool target={target} shown />)

    expect(await screen.findByText("sidePanel.chat.empty.title")).toBeInTheDocument()
    expect(offered()).toEqual([])
  })
})

describe("a conversation opened for an AI action", () => {
  const action: ChatActionSubject = {
    kind: "change",
    actionId: "explain",
    name: "Explain",
    icon: "tabler:star",
  }

  it("sends nothing by itself, and takes the action along with the first message alone", async () => {
    mocks.snapshot = { ...conversation(), action }
    mocks.sendTurn.mockImplementation(async () =>
      turnStream(`a${mocks.questions}`, "Done.", { status: "done" }),
    )
    render(<ChatTool target={target} shown />)

    const shorter = await screen.findByRole("button", {
      name: "sidePanel.chat.actionStart.suggestions.shorter",
    })
    expect(mocks.sendTurn).not.toHaveBeenCalled()
    fireEvent.click(shorter)
    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledOnce())
    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledTimes(2))

    const sent = mocks.sendTurn.mock.calls.map(([{ messages }]) => messages.at(-1)!.parts)
    expect(sent).toEqual([
      [
        { type: "data-action", data: action },
        { type: "text", text: "sidePanel.chat.actionStart.suggestions.shorter" },
      ],
      [{ type: "text", text: "Question 1" }],
    ])
  })

  it("keeps a first message that failed before it was saved, and sends the action with the next", async () => {
    mocks.snapshot = { ...conversation(), action }
    keeps({ ...conversation(), action })
    mocks.sendTurn.mockRejectedValueOnce(new ChatTurnError({ message: "The disk is full." }))
    mocks.sendTurn.mockImplementationOnce(async () => turnStream("a1", "Done."))
    render(<ChatTool target={target} shown />)

    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    expect(await screen.findByText("The disk is full.")).toBeInTheDocument()
    await waitFor(() =>
      expect(mocks.sendMessage).toHaveBeenCalledWith("chatLoad", { chatId: "chat-1" }),
    )
    await act(async () => {})
    expect(screen.getByText("Question 1")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: RETRY })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "send" }))
    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledTimes(2))
    expect(mocks.sendTurn.mock.calls[1]![0].messages.at(-1)!.parts).toEqual([
      { type: "data-action", data: action },
      { type: "text", text: "Question 2" },
    ])
  })
})

describe("the words annotated on the page", () => {
  const croak: PageHighlight = {
    id: "h1",
    text: "croak",
    shown: "a deep, rough call",
    sentence: "Males croak to call a mate.",
  }
  const tadpole: PageHighlight = {
    id: "h2",
    text: "tadpole",
    sentence: "Each tadpole grows legs in spring.",
  }
  const spawn: PageHighlight = { id: "h3", text: "spawn", sentence: "The spawn floats in clumps." }
  /** The words the message box would send. */
  const attached = () => screen.queryAllByRole("listitem").map((item) => item.textContent)
  /** The highlights the `call`th message went with. */
  const sentWith = (call: number) =>
    mocks.sendTurn.mock.calls[call]![0].messages.at(-1)!.parts.flatMap((part) =>
      part.type === "data-highlights" ? part.data.items.map(({ text }) => text) : [],
    )
  const annotated = (...highlights: PageHighlight[]) => {
    mocks.pageState = { readable: true, selection: "", highlights }
  }

  beforeEach(() => {
    annotated(croak, tadpole)
    let answers = 0
    mocks.sendTurn.mockImplementation(async () =>
      turnStream(`a${(answers += 1)}`, "Noted.", { status: "done" }),
    )
  })

  it("go with the next message as they are kept, without their ids on the page", async () => {
    render(<ChatTool target={target} shown />)
    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledOnce())
    expect(mocks.sendTurn.mock.calls[0]![0].messages.at(-1)!.parts).toEqual([
      { type: "text", text: "Question 1" },
      {
        type: "data-highlights",
        data: {
          items: [
            { text: "croak", shown: "a deep, rough call", sentence: "Males croak to call a mate." },
            { text: "tadpole", sentence: "Each tadpole grows legs in spring." },
          ],
        },
      },
    ])
  })

  it("stay off once sent, until the user annotates or removes a word", async () => {
    const { rerender } = render(<ChatTool target={target} shown />)
    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledOnce())
    expect(attached()).toEqual([])

    rerender(<ChatTool target={target} shown />)
    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledTimes(2))
    expect(sentWith(1)).toEqual([])

    annotated(croak, tadpole, spawn)
    rerender(<ChatTool target={target} shown />)
    expect(attached()).toEqual(["croak", "tadpole", "spawn"])
  })

  it("leave out a word the user takes off, until a message is sent", async () => {
    const { rerender } = render(<ChatTool target={target} shown />)
    fireEvent.click(await screen.findByRole("button", { name: "leave out croak" }))
    expect(attached()).toEqual(["tadpole"])

    annotated(croak, tadpole, spawn)
    rerender(<ChatTool target={target} shown />)
    expect(attached()).toEqual(["tadpole", "spawn"])

    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledOnce())
    expect(sentWith(0)).toEqual(["tadpole", "spawn"])

    annotated(croak, tadpole)
    rerender(<ChatTool target={target} shown />)
    expect(attached()).toEqual(["croak", "tadpole"])
  })

  it("are all taken off until the user annotates or removes a word", async () => {
    const { rerender } = render(<ChatTool target={target} shown />)
    fireEvent.click(await screen.findByRole("button", { name: "take the highlights off" }))
    expect(attached()).toEqual([])

    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledOnce())
    expect(sentWith(0)).toEqual([])

    annotated(tadpole)
    rerender(<ChatTool target={target} shown />)
    expect(attached()).toEqual(["tadpole"])
  })
})

describe("a turn that failed", () => {
  const rateLimited = answer("a1", "The goliath", failed("Rate limit reached"))

  it("says how under what it kept, and asks the background for nothing while no turn runs", async () => {
    mocks.snapshot = conversation(question, rateLimited)
    render(<ChatTool target={target} shown />)

    expect(await screen.findByText("The goliath")).toBeInTheDocument()
    expect(screen.getByText("Rate limit reached")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: RETRY })).toBeInTheDocument()
    await waitFor(() => expect(mocks.reconnect).toHaveBeenCalledOnce())
    expect(mocks.sendMessage).not.toHaveBeenCalled()
  })

  it("goes on in a new answer under the failed one", async () => {
    mocks.snapshot = conversation(question, rateLimited)
    const kept = conversation(question, rateLimited, answer("a2", "frog is the largest."))
    keeps(kept)
    goesOnWith(turnStream("a2", "frog is the largest.", { status: "done" }))
    render(<ChatTool target={target} shown />)

    fireEvent.click(await screen.findByRole("button", { name: RETRY }))

    expect(await screen.findByText("frog is the largest.")).toBeInTheDocument()
    expect(screen.getByText("The goliath")).toBeInTheDocument()
    expect(continued()).toHaveLength(1)
    await waitFor(() => expect(screen.queryByText("Rate limit reached")).not.toBeInTheDocument())
    expect(screen.queryByRole("button", { name: RETRY })).not.toBeInTheDocument()
  })

  it("can be tried again once it has failed again", async () => {
    mocks.snapshot = conversation(question, rateLimited)
    goesOnWith(
      turnStream("a2", "frog", failed("Rate limit reached again")),
      turnStream("a3", "is the largest.", { status: "done" }),
    )
    render(<ChatTool target={target} shown />)

    fireEvent.click(await screen.findByRole("button", { name: RETRY }))
    expect(await screen.findByText("Rate limit reached again")).toBeInTheDocument()
    expect(screen.queryByText("Rate limit reached")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: RETRY }))
    expect(await screen.findByText("is the largest.")).toBeInTheDocument()
    expect(continued()).toHaveLength(2)
  })

  // Trying again would be refused the same way: the conversation is as full as it was.
  it("offers a new conversation in place of another try once the conversation is full", async () => {
    mocks.snapshot = conversation(question, answer("a1", "", failed("Too long", "full")))
    render(<ChatTool target={target} shown />)

    expect(await screen.findByText("Too long")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: RETRY })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.newChat" }))
    expect(mocks.startNew).toHaveBeenCalledOnce()
  })

  it("says what the chat itself met when the turn could not be reached", async () => {
    mocks.sendTurn.mockImplementationOnce(
      async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.error(new ChatTurnError({ message: "The background went away" }))
          },
        }),
    )
    render(<ChatTool target={target} shown />)

    fireEvent.click(await screen.findByRole("button", { name: "send" }))

    expect(await screen.findByText("The background went away")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: RETRY })).toBeInTheDocument()
  })
})

describe("the conversation once a turn is over", () => {
  const asked: ChatUIMessage = {
    id: "u2",
    role: "user",
    parts: [{ type: "text", text: "Question 1" }],
  }

  // The panel still shows what the failed step had written. The background
  // did not keep it, so the model never had it.
  it("is what the background kept, and a new message goes after that", async () => {
    const loads = held("chatLoad")
    mocks.sendTurn.mockImplementationOnce(async () =>
      turnStream("a1", "Up to 3.3 kilograms, which", failed("Rate limit reached")),
    )
    render(<ChatTool target={target} shown />)

    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    expect(await screen.findByText(/Up to 3\.3 kilograms/)).toBeInTheDocument()
    expect(await screen.findByText("Rate limit reached")).toBeInTheDocument()
    await waitFor(() => expect(loads).toHaveLength(1))

    const kept = conversation(question, asked, answer("a1", "", failed("Rate limit reached")))
    await act(async () => loads[0]!(kept))
    await waitFor(() => expect(screen.queryByText(/Up to 3\.3 kilograms/)).not.toBeInTheDocument())
    expect(screen.getByText("Rate limit reached")).toBeInTheDocument()

    mocks.sendTurn.mockImplementationOnce(async () => turnStream("a2", "Heavier than a cat."))
    fireEvent.click(screen.getByRole("button", { name: "send" }))
    expect(await screen.findByText("Heavier than a cat.")).toBeInTheDocument()
    expect(mocks.sendTurn.mock.calls[1]![0].messages.map(({ id }) => id)).toEqual([
      "u1",
      "u2",
      "a1",
      expect.any(String),
    ])
    expect(screen.queryByText("Rate limit reached")).not.toBeInTheDocument()
  })

  // The stop button frees the panel at once, while the background is still
  // saving what the turn had.
  it("is read back only once a turn that was stopped has been saved", async () => {
    const stops = held("chatStop")
    mocks.sendTurn.mockImplementationOnce(async () =>
      turnStream("a1", "Up to 3.3 kilograms, which"),
    )
    render(<ChatTool target={target} shown />)

    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    expect(await screen.findByText(/Up to 3\.3 kilograms/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "stop" }))

    expect(await screen.findByRole("button", { name: "send" })).toBeInTheDocument()
    expect(stops).toHaveLength(1)
    expect(mocks.sendMessage.mock.calls.map(([type]) => type)).toEqual(["chatStop"])

    keeps(conversation(question, asked, answer("a1", "Up to 3.3 kilograms", { status: "stopped" })))
    await act(async () => stops[0]!())
    expect(await screen.findByText("Up to 3.3 kilograms")).toBeInTheDocument()
    expect(mocks.sendMessage.mock.calls.map(([type]) => type)).toEqual(["chatStop", "chatLoad"])
  })

  // The conversation as it was when the first turn ended has no word of the second.
  it("is not put over a turn that was asked for while it was read", async () => {
    const loads = held("chatLoad")
    mocks.sendTurn
      .mockImplementationOnce(async () => turnStream("a1", "First answer.", { status: "done" }))
      .mockImplementationOnce(async () => turnStream("a2", "Second answer"))
    render(<ChatTool target={target} shown />)

    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    await waitFor(() => expect(loads).toHaveLength(1))
    fireEvent.click(await screen.findByRole("button", { name: "send" }))
    expect(await screen.findByText("Second answer")).toBeInTheDocument()

    await act(async () => loads[0]!(conversation(question, asked, answer("a1", "First answer."))))

    expect(screen.getByText("Question 2")).toBeInTheDocument()
    expect(screen.getByText("Second answer")).toBeInTheDocument()
  })
})

describe("an answer written again after earlier messages were summarized", () => {
  const SUMMARIZED = "sidePanel.chat.compaction.done"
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
    mocks.snapshot = conversation(question, {
      id: "a1",
      role: "assistant",
      parts: [line, { type: "step-start" }, { type: "text", text: "Probably a toad." }],
    })
    mocks.sendTurn.mockImplementationOnce(async () => streamOf(newAnswer))
    render(<ChatTool target={target} shown />)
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
    mocks.snapshot = conversation(question, { id: "a2", role: "assistant", parts: [line] })
    mocks.reconnect.mockImplementationOnce(async () => streamOf(newAnswer))
    render(<ChatTool target={target} shown />)

    expect(await screen.findByText("It is the goliath frog.")).toBeInTheDocument()
    expect(screen.getAllByText(SUMMARIZED)).toHaveLength(1)
  })
})

describe("images", () => {
  const imagesShown = () => screen.getByRole("status", { name: "images" })

  it("keeps the images attached before it sends the message that names them", async () => {
    mocks.snapshot = conversation()
    mocks.sendTurn.mockImplementationOnce(async () => turnStream("a1", "A goliath frog."))
    render(<ChatTool target={target} shown />)

    fireEvent.click(await screen.findByRole("button", { name: "attach" }))
    await waitFor(() => expect(imagesShown()).toHaveTextContent("done"))
    fireEvent.click(screen.getByRole("button", { name: "send" }))

    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalledOnce())
    const [chatId, kept] = mocks.saveChatImages.mock.calls[0]!
    expect(chatId).toBe("chat-1")
    const [image] = kept as { id: string; mediaType: string; data: Uint8Array }[]
    expect(image).toEqual({
      id: expect.any(String),
      mediaType: "image/webp",
      data: new Uint8Array([1, 2, 3]),
    })
    expect(mocks.saveChatImages.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.sendTurn.mock.invocationCallOrder[0]!,
    )
    expect(mocks.sendTurn.mock.calls[0]![0].messages.at(-1)!.parts).toEqual([
      {
        type: "data-image",
        data: { id: image!.id, mediaType: "image/webp", width: 800, height: 600, bytes: 3 },
      },
      { type: "text", text: "Question 1" },
    ])
    // The message took the images with it.
    expect(imagesShown()).toHaveTextContent("")
  })

  it("sends a suggestion clicked twice once, with the images, while they are kept", async () => {
    mocks.snapshot = conversation()
    mocks.page = { tabId: 7, title: "Goliath frogs", url: "https://www.youtube.com/watch?v=x" }
    mocks.session = { user: { id: "u" } }
    let kept = () => {}
    mocks.saveChatImages.mockImplementationOnce(
      async () => await new Promise<void>((resolve) => (kept = resolve)),
    )
    mocks.sendTurn.mockImplementation(async () => turnStream("a1", "A goliath frog."))
    render(<ChatTool target={target} shown />)

    fireEvent.click(await screen.findByRole("button", { name: "attach" }))
    await waitFor(() => expect(imagesShown()).toHaveTextContent("done"))
    const summarize = screen.getByRole("button", {
      name: "sidePanel.chat.suggestions.summarizeVideo",
    })
    fireEvent.click(summarize)
    fireEvent.click(summarize)
    await waitFor(() => expect(mocks.saveChatImages).toHaveBeenCalledOnce())
    kept()

    await waitFor(() => expect(mocks.sendTurn).toHaveBeenCalled())
    await act(async () => {})
    expect(mocks.sendTurn).toHaveBeenCalledOnce()
    expect(
      mocks.sendTurn.mock.calls[0]![0].messages.map(({ parts }) => parts.map(({ type }) => type)),
    ).toEqual([["data-image", "text", "data-page"]])
  })

  it("goes on without the images when the model could not take them", async () => {
    const refused: ChatTurnState = {
      status: "failed",
      kind: "error",
      error: { message: "No images", imagesRefused: true },
    }
    mocks.snapshot = conversation(question, answer("a1", "", refused))
    render(<ChatTool target={target} shown />)

    fireEvent.click(
      await screen.findByRole("button", { name: "sidePanel.chat.images.retryWithout" }),
    )
    await waitFor(() =>
      expect(continued().at(-1)![0].metadata).toEqual({ continueTurn: true, dropImages: true }),
    )
  })
})

describe("a turn that waits for the user", () => {
  const waiting: ChatUIMessage = {
    id: "a1",
    role: "assistant",
    metadata: { turn: { status: "waiting" } },
    parts: [
      { type: "step-start" },
      {
        type: "dynamic-tool",
        toolName: "delete_notes",
        toolCallId: "call_1",
        state: "approval-requested",
        input: { ids: ["n1"] },
        approval: { id: "ap_1", descriptor: { notebase: "Words", notes: [{ term: "frog" }] } },
      },
    ],
  }

  /** The decisions the background was asked to go on with. */
  const decided = () =>
    mocks.reconnect.mock.calls.flatMap(([options]) => {
      const { decisions } = (options.metadata ?? {}) as { decisions?: unknown }
      return decisions ? [decisions] : []
    })

  beforeEach(() => {
    mocks.snapshot = conversation(question, waiting)
  })

  it("shows what the call would do, and goes on with the turn as the user answered", async () => {
    render(<ChatTool target={target} shown />)
    expect(await screen.findByText("frog")).toBeInTheDocument()
    expect(screen.getByText("sidePanel.chat.approval.irreversible")).toBeInTheDocument()

    fireEvent.click(screen.getByText("sidePanel.chat.approval.allowOnce"))
    await waitFor(() => expect(decided()).toEqual([[{ approvalId: "ap_1", approved: true }]]))
    expect(mocks.writeChat).not.toHaveBeenCalled()
  })

  it("goes on with the calls not run when the user does not allow them", async () => {
    render(<ChatTool target={target} shown />)
    fireEvent.click(await screen.findByText("sidePanel.chat.approval.deny"))
    await waitFor(() => expect(decided()).toEqual([[{ approvalId: "ap_1", approved: false }]]))
  })

  it("lets the tool run without asking from then on, saved before the turn goes on", async () => {
    render(<ChatTool target={target} shown />)
    fireEvent.click(await screen.findByText("sidePanel.chat.approval.allowAlways"))
    await waitFor(() => expect(decided()).toEqual([[{ approvalId: "ap_1", approved: true }]]))

    const update = mocks.writeChat.mock.calls[0]![0] as (chat: unknown) => unknown
    expect(update({ providerId: "p1", toolPermissions: { update_notes: "off" } })).toEqual({
      toolPermissions: { update_notes: "off", delete_notes: "allow" },
    })
    const resumed = mocks.reconnect.mock.calls.findIndex(
      ([options]) => (options.metadata as { decisions?: unknown } | undefined)?.decisions,
    )
    expect(mocks.writeChat.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.reconnect.mock.invocationCallOrder[resumed]!,
    )
  })
})
