// @vitest-environment jsdom

import type { ChatUIMessage } from "@/utils/chat/types"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest"
import { browser } from "#imports"
import { ChatMessages } from "../chat-messages"

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(type: string, data: unknown) => Promise<void>>(async () => {}),
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))

// The images kept in this browser: one, and no other.
vi.mock("@/utils/chat/image-store", () => ({
  readChatImages: vi.fn<(ids: readonly string[]) => Promise<Map<string, unknown>>>(
    async (ids) =>
      new Map(
        ids
          .filter((id) => id === "kept")
          .map((id) => [id, { mediaType: "image/webp", data: new Uint8Array([1, 2, 3]) }]),
      ),
  ),
}))

beforeAll(() => {
  // jsdom has no object URLs.
  URL.createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:kept")
  URL.revokeObjectURL = vi.fn<(url: string) => void>()
})

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, substitutions?: unknown[]) =>
      substitutions?.length ? `${key}(${substitutions.join(",")})` : key,
  },
  getUiLocale: () => "en",
}))

const question: ChatUIMessage = {
  id: "u1",
  role: "user",
  parts: [
    { type: "text", text: "What does this mean?" },
    { type: "data-page", data: { title: "Goliath frog", url: "https://example.com/frog" } },
    { type: "data-selection", data: { text: "ephemeral engineering" } },
  ],
}

const answer: ChatUIMessage = {
  id: "a1",
  role: "assistant",
  metadata: { model: "Claude Haiku 5.5" },
  parts: [
    { type: "step-start" },
    { type: "reasoning", text: "The user asks about a phrase.", state: "done" },
    {
      type: "dynamic-tool",
      toolName: "read_page",
      toolCallId: "call_1",
      state: "output-available",
      input: { find: "ephemeral" },
      output: { text: "Males build nests…" },
    },
    {
      type: "dynamic-tool",
      toolName: "create_notes",
      title: "Create notes",
      toolCallId: "call_2",
      state: "output-available",
      input: {},
      output: { text: "The server refused.", isError: true },
    },
    {
      type: "dynamic-tool",
      toolName: "merge_notebases",
      title: "Merge notebases",
      toolCallId: "call_2b",
      state: "output-available",
      input: {},
      output: { text: "Merged." },
    },
    {
      type: "data-compaction",
      id: "c0",
      data: { state: "done", kind: "summary", summary: "So far…" },
    },
    { type: "text", text: "It means **short-lived**.", state: "done" },
  ],
}

function renderMessages(overrides: Partial<Parameters<typeof ChatMessages>[0]> = {}) {
  const props = {
    messages: [question, answer],
    status: "ready" as const,
    failure: null,
    onRetry: vi.fn<() => void>(),
    onRegenerate: vi.fn<() => void>(),
    onAnswer: vi.fn<Parameters<typeof ChatMessages>[0]["onAnswer"]>(),
    ...overrides,
  }
  render(<ChatMessages {...props} />)
  return props
}

/** Opens the steps of an answer, folded into one line, whose line says `name`. */
function openSteps(name: RegExp | string) {
  fireEvent.click(screen.getByRole("button", { name }))
}

/** The line a step's title is on. */
function lineOf(title: string) {
  return screen.getByText(title).closest('[data-slot="trace-line"]')
}

describe("ChatMessages", () => {
  it("shows a question with what was sent along: the selection, and the page as a link", () => {
    renderMessages()
    expect(screen.getByText("What does this mean?")).toBeInTheDocument()
    expect(screen.getByText("ephemeral engineering")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Goliath frog" })).toHaveAttribute(
      "href",
      "https://example.com/frog",
    )
  })

  it("shows the words annotated on the page a question was sent with, as a tag that opens to each", () => {
    renderMessages({
      messages: [
        {
          id: "u2",
          role: "user",
          parts: [
            { type: "text", text: "Save the 3 words I highlighted to my Notebase" },
            {
              type: "data-highlights",
              data: {
                items: [
                  {
                    text: "bousculent",
                    shown: "jostling",
                    sentence: "Ces convois bousculent les habitudes.",
                  },
                  { text: "feu de paille", sentence: "Ce sera un feu de paille." },
                ],
                omitted: 1,
              },
            },
          ],
        },
      ],
    })
    // Closed, it says how many went, the ones left out for room too.
    const tag = screen.getByRole("button", { name: "sidePanel.chat.context.highlightsOther(3)" })
    expect(screen.queryByText("bousculent")).toBeNull()

    fireEvent.click(tag)
    expect(screen.getByText("bousculent")).toBeInTheDocument()
    expect(screen.getByText("· jostling")).toBeInTheDocument()
    // Its sentence shows on hover.
    expect(screen.getByText("bousculent").parentElement).toHaveAttribute(
      "title",
      "Ces convois bousculent les habitudes.",
    )
    expect(screen.getByText("feu de paille")).toBeInTheDocument()
    expect(screen.getByText("sidePanel.chat.approval.moreOne(1)")).toBeInTheDocument()
  })

  it("starts a conversation from a selection card with the card the user ran, and its answer", () => {
    const run = {
      source: { kind: "action" as const, actionId: "an-action-since-deleted" },
      name: "Dictionary",
      targetCode: "en" as const,
    }
    renderMessages({
      messages: [
        {
          id: "u0",
          role: "user",
          parts: [
            { type: "data-selection", data: { text: "consolidates" } },
            { type: "data-cardRun", data: run },
          ],
        },
        {
          id: "a0",
          role: "assistant",
          metadata: { turn: { status: "done" } },
          parts: [
            {
              type: "data-card",
              data: {
                ...run,
                selection: "consolidates",
                answer: { Term: "consolidate", Definition: "to make stronger" },
                provider: "DeepSeek",
              },
            },
          ],
        },
        question,
      ],
    })

    expect(screen.getByText("consolidates")).toBeInTheDocument()
    expect(screen.getByText("Dictionary")).toBeInTheDocument()
    // Its action is gone: the answer shows as its fields' text.
    expect(screen.getByText(/Term: consolidate\s+Definition: to make stronger/)).toBeInTheDocument()
    expect(screen.getByText("Dictionary · DeepSeek")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "action.copy" })).toHaveLength(1)
  })

  it("names a translation card in the interface's language", () => {
    const run = {
      source: { kind: "translation" as const },
      name: "Traduction",
      targetCode: "ja" as const,
    }
    renderMessages({
      messages: [
        { id: "u0", role: "user", parts: [{ type: "data-cardRun", data: run }] },
        {
          id: "a0",
          role: "assistant",
          metadata: { turn: { status: "done" } },
          parts: [
            {
              type: "data-card",
              data: { ...run, selection: "frog", answer: "カエル", provider: "Google" },
            },
          ],
        },
        question,
      ],
    })

    expect(screen.getByText("action.translation")).toBeInTheDocument()
    expect(screen.getByText("カエル")).toBeInTheDocument()
    expect(screen.getByText("action.translation · Google")).toBeInTheDocument()
  })

  it("shows an answer as what the model did, folded into one line once done, and what it said", () => {
    renderMessages()
    // One line counts the steps, and says which failed.
    const steps = screen.getByRole("button", { name: /sidePanel\.chat\.steps\.countOther\(4\)/ })
    expect(steps).toHaveTextContent(
      "sidePanel.chat.steps.countOther(4) · sidePanel.chat.steps.failedOne(1)",
    )
    expect(screen.queryByText("thinking.complete")).toBeNull()

    fireEvent.click(steps)
    expect(screen.getByText("thinking.complete")).toBeInTheDocument()
    expect(screen.getByText("sidePanel.chat.tools.searchedPage(ephemeral)")).toBeInTheDocument()
    // The server's titles are in English: a tool this version knows gets its own, a newer one the server's.
    expect(screen.getByText("sidePanel.chat.tools.notebook.createNotes")).toBeInTheDocument()
    expect(screen.queryByText("Create notes")).not.toBeInTheDocument()
    expect(screen.getByText("Merge notebases")).toBeInTheDocument()
    expect(screen.getByText("sidePanel.chat.compaction.done")).toBeInTheDocument()
    expect(screen.getByText("short-lived").tagName).toBe("STRONG")
    expect(screen.getByText("Claude Haiku 5.5")).toBeInTheDocument()
  })

  it("marks a tool call that failed by its icon, and one still running only while the answer is written", () => {
    const pending: ChatUIMessage = {
      id: "a2",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "read_page",
          toolCallId: "call_3",
          state: "input-available",
          input: {},
        },
      ],
    }
    const { unmount } = render(
      <ChatMessages
        messages={[question, answer, question, pending]}
        status="streaming"
        failure={null}
        onRetry={() => {}}
        onRegenerate={() => {}}
        onAnswer={() => {}}
      />,
    )
    // The steps being taken: the one it is on, and how many so far.
    const live = lineOf("sidePanel.chat.tools.readingPage")
    expect(live).toHaveAttribute("data-status", "running")
    expect(live).toHaveTextContent("· sidePanel.chat.steps.countOne(1)")

    // Only the icon of a step that failed is red: the line is not.
    openSteps(/sidePanel\.chat\.steps\.failedOne\(1\)/)
    const failed = lineOf("sidePanel.chat.tools.notebook.createNotes")
    expect(failed).not.toHaveAttribute("data-status")
    expect(failed?.querySelector(".tabler-icon-alert-triangle")).toHaveClass("text-destructive")
    unmount()

    // The turn was cut off: the call never got its result, and is not shown as running.
    renderMessages({ messages: [question, pending] })
    openSteps("sidePanel.chat.steps.countOne(1)")
    expect(lineOf("sidePanel.chat.tools.readPage")).not.toHaveAttribute("data-status")
  })

  it("shows what each call to the video's transcript did, by what it asked for", () => {
    const call = (toolCallId: string, input: unknown, done = true) => ({
      type: "dynamic-tool" as const,
      toolName: "read_transcript",
      toolCallId,
      ...(done
        ? { state: "output-available" as const, input, output: { text: "[1:00] …" } }
        : { state: "input-available" as const, input }),
    })
    const transcriptAnswer: ChatUIMessage = {
      id: "a3",
      role: "assistant",
      parts: [
        call("t1", {}),
        call("t2", { part: 3 }),
        call("t3", { from: "1:00", to: "1:30" }),
        // Seconds read as the tool reads them; only `to` reads from the start.
        call("t4", { from: 90 }),
        call("t5", { to: "2:00" }),
        call("t6", { find: " dance " }),
        // A time that is no time is read as no stretch, as the tool refuses it.
        call("t7", { from: "soon" }),
        call("t8", { find: "dance" }, false),
        call("t9", { from: "1:00" }, false),
      ],
    }
    renderMessages({ messages: [question, transcriptAnswer], status: "streaming" })
    openSteps(/sidePanel\.chat\.steps\.countOther\(9\)/)
    for (const title of [
      "sidePanel.chat.tools.readTranscriptPart(3)",
      "sidePanel.chat.tools.readTranscriptRange(1:00,1:30)",
      "sidePanel.chat.tools.readTranscriptFrom(1:30)",
      "sidePanel.chat.tools.readTranscriptRange(0:00,2:00)",
      "sidePanel.chat.tools.searchedTranscript(dance)",
      "sidePanel.chat.tools.searchingTranscript(dance)",
    ]) {
      expect(screen.getByText(title)).toBeInTheDocument()
    }
    expect(screen.getAllByText("sidePanel.chat.tools.readTranscript")).toHaveLength(2)
    // The last, on its line and on the group's.
    expect(screen.getAllByText("sidePanel.chat.tools.readingTranscript")).toHaveLength(2)
  })

  it("does not count a call that found nothing as failed, and says it found nothing", () => {
    renderMessages({
      messages: [
        question,
        {
          id: "a-empty",
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "read_transcript",
              toolCallId: "call_empty",
              state: "output-available",
              input: {},
              output: { text: "This video has no captions.", isError: true, outcome: "empty" },
            },
            { type: "text", text: "It has no captions." },
          ],
        },
      ],
    })
    openSteps("sidePanel.chat.steps.countOne(1)")
    const line = lineOf("sidePanel.chat.tools.readTranscript")
    expect(line).toHaveTextContent("· sidePanel.chat.steps.empty")
    expect(line?.querySelector(".tabler-icon-alert-triangle")).toBeNull()
  })

  it("shows the parts of a page read one after another as one line", () => {
    const part = (toolCallId: string, input: Record<string, unknown>) => ({
      type: "dynamic-tool" as const,
      toolName: "read_page",
      toolCallId,
      state: "output-available" as const,
      input,
      output: { text: "…" },
    })
    renderMessages({
      messages: [
        question,
        {
          id: "a-parts",
          role: "assistant",
          parts: [part("p1", {}), part("p2", { part: 2 }), part("p3", { part: 3 })],
        },
      ],
    })
    openSteps("sidePanel.chat.steps.countOther(3)")
    expect(lineOf("sidePanel.chat.tools.readPage")).toHaveTextContent(
      "· sidePanel.chat.steps.parts(1,3)",
    )
    expect(screen.queryByText("sidePanel.chat.tools.readPagePart(2)")).toBeNull()
  })

  it("says where the user stopped an answer, under what it got to", () => {
    renderMessages({
      messages: [
        question,
        {
          id: "a-stopped",
          role: "assistant",
          metadata: { turn: { status: "stopped" } },
          parts: [{ type: "text", text: "The goliath frog is" }],
        },
      ],
    })
    expect(screen.getByText("sidePanel.chat.stopped")).toBeInTheDocument()
  })

  // A provider that streams a call's input has the AI SDK keep such a call by its name.
  it("shows a call to a tool that is not there as a call that failed", () => {
    const madeUp: ChatUIMessage = {
      id: "a3",
      role: "assistant",
      parts: [
        {
          type: "tool-functions.read_page",
          toolCallId: "call_4",
          state: "output-error",
          input: {},
          errorText: "No such tool.",
        },
      ],
    }
    renderMessages({ messages: [question, madeUp] })
    openSteps(/sidePanel\.chat\.steps\.failedOne\(1\)/)
    expect(lineOf("functions.read page")?.querySelector(".tabler-icon-alert-triangle")).toBeTruthy()
  })

  it("says once in an answer that earlier results were cut, however often they were", () => {
    const cut = (id: string) =>
      ({ type: "data-compaction", id, data: { state: "done", kind: "trimmed" } }) as const
    const shortened: ChatUIMessage = {
      id: "a4",
      role: "assistant",
      parts: [
        cut("c0"),
        { type: "text", text: "First." },
        cut("c1"),
        // Leaves out only what the panel never showed.
        { type: "data-compaction", id: "c2", data: { state: "done", kind: "state" } },
        { type: "text", text: "Second." },
      ],
    }
    renderMessages({ messages: [question, shortened] })
    expect(screen.getAllByText("sidePanel.chat.compaction.done")).toHaveLength(1)
  })

  it("shows nothing for an answer that ended before it had written a thing", () => {
    const blank: ChatUIMessage = {
      id: "a5",
      role: "assistant",
      metadata: { model: "Claude Haiku 5.5", turn: { status: "stopped" } },
      parts: [{ type: "step-start" }],
    }
    renderMessages({ messages: [question, blank] })
    expect(screen.queryByText("Claude Haiku 5.5")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "action.regenerate" })).toBeNull()
  })

  // A summary that could not be written, or that the user stopped, leaves a record that
  // says nothing; one the browser cut short leaves it still saying it is being written.
  it.each([
    ["was not written", { state: "done" }],
    ["was still being written", { state: "running" }],
    ["only left out what the panel never showed", { state: "done", kind: "state" }],
  ] as const)(
    "shows nothing for an answer that holds only a record whose summary %s",
    (_name, data) => {
      const blank: ChatUIMessage = {
        id: "a6",
        role: "assistant",
        metadata: { model: "Claude Haiku 5.5", turn: { status: "stopped" } },
        parts: [{ type: "data-compaction", id: "c0", data }],
      }
      renderMessages({ messages: [question, blank] })
      expect(document.querySelectorAll('[data-slot="message"]')).toHaveLength(1)
      expect(screen.queryByText("Claude Haiku 5.5")).not.toBeInTheDocument()
      expect(screen.queryByRole("button", { name: "action.regenerate" })).toBeNull()
    },
  )

  it("shows an answer that holds only the line of a cut or a summary", () => {
    const cut: ChatUIMessage = {
      id: "a7",
      role: "assistant",
      metadata: { turn: { status: "stopped" } },
      parts: [{ type: "data-compaction", id: "c0", data: { state: "done", kind: "trimmed" } }],
    }
    renderMessages({ messages: [question, cut] })
    expect(screen.getByText("sidePanel.chat.compaction.done")).toBeInTheDocument()
  })

  it("offers to answer again under the last answer only, once it is over", () => {
    const { onRegenerate } = renderMessages({ messages: [question, answer, question, answer] })
    const buttons = screen.getAllByRole("button", { name: "action.regenerate" })
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0]!)
    expect(onRegenerate).toHaveBeenCalledOnce()
  })

  it("has no answer-again while an answer is written", () => {
    renderMessages({ status: "streaming" })
    expect(screen.queryByRole("button", { name: "action.regenerate" })).toBeNull()
  })

  it("says it is thinking between the question and the answer's first word", () => {
    renderMessages({ messages: [question], status: "submitted" })
    expect(screen.getByText("thinking.label")).toBeInTheDocument()
  })

  it("shows a failed turn with what the user can do about it", () => {
    const { onRetry } = renderMessages({
      messages: [question],
      failure: {
        message: "Quota used up",
        action: { label: "Upgrade", url: "https://readfrog.app/pricing" },
        builtInAiRequestId: "6f1d1c1e-0000-4000-8000-000000000000",
      },
    })
    const alert = within(screen.getByRole("alert"))
    expect(alert.getByText("Quota used up")).toBeInTheDocument()
    expect(alert.getByText(/6f1d1c1e/)).toBeInTheDocument()

    fireEvent.click(alert.getByRole("button", { name: "Upgrade" }))
    expect(mocks.sendMessage).toHaveBeenCalledWith("openPage", {
      url: "https://readfrog.app/pricing",
      active: true,
    })
    fireEvent.click(alert.getByRole("button", { name: "sidePanel.chat.retry" }))
    expect(onRetry).toHaveBeenCalledOnce()
    // Nothing to answer again: the turn did not finish.
    expect(screen.queryByRole("button", { name: "action.regenerate" })).toBeNull()
    expect(alert.queryByRole("button", { name: "sidePanel.chat.newChat" })).toBeNull()
  })

  it("offers only what the failure leaves to do", () => {
    const onNewChat = vi.fn<() => void>()
    renderMessages({
      messages: [question],
      failure: { message: "Too long" },
      onRetry: undefined,
      onNewChat,
    })
    const alert = within(screen.getByRole("alert"))
    expect(alert.queryByRole("button", { name: "sidePanel.chat.retry" })).toBeNull()
    fireEvent.click(alert.getByRole("button", { name: "sidePanel.chat.newChat" }))
    expect(onNewChat).toHaveBeenCalledOnce()
  })

  it("shows the images a question was sent with, and says so of one no longer kept", async () => {
    renderMessages({
      messages: [
        {
          id: "u1",
          role: "user",
          parts: [
            {
              type: "data-image",
              data: { id: "kept", mediaType: "image/webp", width: 800, height: 600, bytes: 3 },
            },
            {
              type: "data-image",
              data: { id: "gone", mediaType: "image/webp", width: 800, height: 600, bytes: 3 },
            },
            { type: "text", text: "Which frog is this?" },
          ],
        },
      ],
    })
    expect(await screen.findByRole("img", { name: "sidePanel.chat.images.missing" })).toBeVisible()
    const view = screen.getByRole("button", { name: "sidePanel.chat.images.view" })
    await vi.waitFor(() => expect(view).toBeEnabled())
    expect(view.querySelector("img")).toHaveAttribute("src", "blob:kept")
  })

  it("offers to go on without the images when the model could not take them", () => {
    const onRetryWithoutImages = vi.fn<() => void>()
    const { onRetry } = renderMessages({
      messages: [question],
      failure: { message: "No images", imagesRefused: true },
      onRetryWithoutImages,
    })
    const alert = within(screen.getByRole("alert"))
    fireEvent.click(alert.getByRole("button", { name: "sidePanel.chat.images.retryWithout" }))
    expect(onRetryWithoutImages).toHaveBeenCalledOnce()
    fireEvent.click(alert.getByRole("button", { name: "sidePanel.chat.retry" }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it("does not offer to go on without images for any other failure", () => {
    renderMessages({
      messages: [question],
      failure: { message: "Invalid API key" },
      onRetryWithoutImages: vi.fn<() => void>(),
    })
    expect(screen.queryByRole("button", { name: "sidePanel.chat.images.retryWithout" })).toBeNull()
  })

  it("marks where the conversation went on without its images", () => {
    renderMessages({
      messages: [
        question,
        {
          id: "a1",
          role: "assistant",
          metadata: { turn: { status: "failed", kind: "error", error: { message: "No images" } } },
          parts: [
            { type: "data-compaction", id: "images", data: { state: "done", kind: "images" } },
          ],
        },
      ],
    })
    expect(screen.getByText("sidePanel.chat.compaction.images")).toBeInTheDocument()
  })

  describe("a web page the model read", () => {
    const readUrl = (
      toolCallId: string,
      input: Record<string, unknown>,
      output?: Record<string, unknown>,
    ): ChatUIMessage["parts"][number] =>
      output
        ? {
            type: "dynamic-tool",
            toolName: "read_url",
            toolCallId,
            state: "output-available",
            input,
            output,
          }
        : {
            type: "dynamic-tool",
            toolName: "read_url",
            toolCallId,
            state: "input-available",
            input,
          }
    const answerWith = (...parts: ChatUIMessage["parts"]): ChatUIMessage => ({
      id: "a-web",
      role: "assistant",
      parts,
    })
    /** The browser's prompt for a site, answered as `granted` says. */
    const answersPrompt = (granted: boolean) => {
      const original = browser.permissions.request
      const request = vi.fn<(permissions: { origins?: string[] }) => Promise<boolean>>(
        async () => granted,
      )
      browser.permissions.request = request
      onTestFinished(() => {
        browser.permissions.request = original
      })
      return request
    }

    it("names the site it was read from, with the part or the words looked for", () => {
      const url = "https://www.example.com/frogs"
      renderMessages({
        messages: [
          question,
          answerWith(
            readUrl("w1", { url }, { text: "Frogs…" }),
            readUrl("w2", { url, part: 2 }, { text: "More frogs…" }),
            readUrl("w3", { url, find: "goliath" }, { text: "The goliath frog…" }),
          ),
        ],
      })
      openSteps("sidePanel.chat.steps.countOther(3)")
      expect(screen.getByText("sidePanel.chat.tools.readSite(example.com)")).toBeInTheDocument()
      expect(
        screen.getByText("sidePanel.chat.tools.readSitePart(example.com,2)"),
      ).toBeInTheDocument()
      expect(
        screen.getByText("sidePanel.chat.tools.searchedSite(example.com,goliath)"),
      ).toBeInTheDocument()
    })

    it("says it is reading a page while it is, before its address has come in", () => {
      renderMessages({
        messages: [
          question,
          answerWith(readUrl("w1", { url: "https://example.com/a" }), readUrl("w2", {})),
        ],
        status: "streaming",
      })
      openSteps(/sidePanel\.chat\.steps\.countOther\(2\)/)
      expect(screen.getByText("sidePanel.chat.tools.readingSite(example.com)")).toBeInTheDocument()
      // The last, on its line and on the group's.
      expect(screen.getAllByText("sidePanel.chat.tools.readingWebPage")).toHaveLength(2)
    })

    it("offers to allow a site the browser keeps Read Frog off, asking from the click itself", async () => {
      const request = answersPrompt(true)
      renderMessages({
        messages: [
          question,
          answerWith(
            readUrl(
              "w1",
              { url: "https://example.com/frogs" },
              {
                text: "Read Frog may not read example.com.",
                isError: true,
                siteAccess: "https://example.com/*",
              },
            ),
          ),
        ],
      })
      fireEvent.click(
        screen.getByRole("button", { name: "sidePanel.chat.tools.allowSite(example.com)" }),
      )
      expect(request).toHaveBeenCalledWith({ origins: ["https://example.com/*"] })
      await waitFor(() =>
        expect(screen.getByText("sidePanel.chat.tools.siteAllowed")).toBeInTheDocument(),
      )
      expect(screen.queryByRole("button", { name: /allowSite/ })).toBeNull()
    })

    it("keeps the button when the user turns the browser's prompt down", async () => {
      const request = answersPrompt(false)
      renderMessages({
        messages: [
          question,
          answerWith(
            readUrl(
              "w1",
              { url: "https://example.com/frogs" },
              { text: "Not allowed.", isError: true, siteAccess: "https://example.com/*" },
            ),
          ),
        ],
      })
      const button = screen.getByRole("button", {
        name: "sidePanel.chat.tools.allowSite(example.com)",
      })
      fireEvent.click(button)
      await waitFor(() => expect(request).toHaveBeenCalledOnce())
      expect(button).toBeInTheDocument()
      expect(screen.queryByText("sidePanel.chat.tools.siteAllowed")).toBeNull()
    })
  })

  describe("a web search", () => {
    const search = (
      toolCallId: string,
      input: Record<string, unknown>,
      output?: Record<string, unknown>,
    ): ChatUIMessage["parts"][number] =>
      output
        ? {
            type: "dynamic-tool",
            toolName: "web_search",
            toolCallId,
            state: "output-available",
            input,
            output,
          }
        : {
            type: "dynamic-tool",
            toolName: "web_search",
            toolCallId,
            state: "input-available",
            input,
          }

    it("names what it searched for: the first search, and how many more", () => {
      renderMessages({
        messages: [
          question,
          {
            id: "a-search",
            role: "assistant",
            parts: [
              search("s1", { queries: ["goliath frog"] }, { text: "No results." }),
              search(
                "s2",
                { queries: ["goliath frog", "Conraua goliath", "giant frog"] },
                { text: "No results." },
              ),
              search("s3", { queries: [" "] }),
            ],
          },
        ],
        status: "streaming",
      })
      openSteps(/sidePanel\.chat\.steps\.countOther\(3\)/)
      expect(
        screen.getByText("sidePanel.chat.tools.searchedWebFor(goliath frog)"),
      ).toBeInTheDocument()
      expect(
        screen.getByText("sidePanel.chat.tools.searchedWebForMore(goliath frog,2)"),
      ).toBeInTheDocument()
      expect(screen.getAllByText("sidePanel.chat.tools.searchingWeb")).toHaveLength(2)
    })

    it("lists the pages it found as links, and only web pages", () => {
      renderMessages({
        messages: [
          question,
          {
            id: "a-search",
            role: "assistant",
            parts: [
              search(
                "s1",
                { queries: ["goliath frog"] },
                {
                  text: "2 results…",
                  sources: [
                    {
                      title: "Goliath frog - Wikipedia",
                      url: "https://en.wikipedia.org/wiki/Goliath_frog",
                    },
                    { title: "Sneaky", url: "javascript:alert(1)" },
                    { title: "", url: "https://amphibiaweb.org/species/1234" },
                  ],
                },
              ),
            ],
          },
        ],
      })
      // The group counts the pages found; its search opens to them.
      openSteps("sidePanel.chat.steps.countOne(1) · sidePanel.chat.steps.sourcesOther(2)")
      fireEvent.click(screen.getByText("sidePanel.chat.tools.searchedWebFor(goliath frog)"))
      expect(screen.getByRole("link", { name: /Goliath frog - Wikipedia/ })).toHaveAttribute(
        "href",
        "https://en.wikipedia.org/wiki/Goliath_frog",
      )
      expect(screen.getByRole("link", { name: /amphibiaweb\.org/ })).toHaveAttribute(
        "href",
        "https://amphibiaweb.org/species/1234",
      )
      expect(screen.queryByText("Sneaky")).toBeNull()
      expect(screen.queryByText("2 results…")).toBeNull()
    })
  })

  it("shows what the user can do about a tool's answer under its line", () => {
    mocks.sendMessage.mockClear()
    renderMessages({
      messages: [
        question,
        {
          id: "a-action",
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "web_search",
              toolCallId: "s1",
              state: "output-available",
              input: { queries: ["goliath frog"] },
              output: {
                text: "Searching the web needs Pro.",
                isError: true,
                action: { label: "Upgrade", url: "https://readfrog.app/pricing" },
              },
            },
          ],
        },
      ],
    })
    fireEvent.click(screen.getByRole("button", { name: "Upgrade" }))
    expect(mocks.sendMessage).toHaveBeenCalledWith("openPage", {
      url: "https://readfrog.app/pricing",
      active: true,
    })
  })

  describe("calls that wait for the user", () => {
    const deleteCall = (id: string, part: Record<string, unknown>) =>
      ({
        type: "dynamic-tool",
        toolName: "delete_notes",
        toolCallId: id,
        input: { ids: ["n1", "n2"] },
        ...part,
      }) as ChatUIMessage["parts"][number]

    const waiting: ChatUIMessage = {
      id: "a2",
      role: "assistant",
      metadata: { turn: { status: "waiting" } },
      parts: [
        { type: "step-start" },
        { type: "text", text: "I will delete them.", state: "done" },
        deleteCall("call_1", {
          state: "approval-requested",
          approval: {
            id: "ap_1",
            descriptor: {
              notebase: "Words",
              notes: [{ term: "frog", detail: "an amphibian" }],
              more: 1,
            },
          },
        }),
      ],
    }

    it("shows one card with what the calls would do, and nothing under the answer", () => {
      const { onAnswer } = renderMessages({ messages: [question, waiting] })
      expect(screen.getByText("sidePanel.chat.approval.deleteNotesOther(2)")).toBeInTheDocument()
      expect(screen.getByText("sidePanel.chat.approval.inNotebase(Words)")).toBeInTheDocument()
      expect(screen.getByText("frog")).toBeInTheDocument()
      expect(screen.getByText("an amphibian")).toBeInTheDocument()
      expect(screen.getByText("sidePanel.chat.approval.moreOne(1)")).toBeInTheDocument()
      expect(screen.queryByLabelText("action.regenerate")).not.toBeInTheDocument()

      fireEvent.click(screen.getByText("sidePanel.chat.approval.deny"))
      expect(onAnswer).toHaveBeenCalledWith([waiting.parts[2]], "deny")
      // Answered once: the turn that takes the answer replaces the card.
      fireEvent.click(screen.getByText("sidePanel.chat.approval.allowOnce"))
      expect(onAnswer).toHaveBeenCalledTimes(1)
    })

    it("can be answered again once a request ends with the calls still waiting", () => {
      const onAnswer = vi.fn<Parameters<typeof ChatMessages>[0]["onAnswer"]>()
      const props = {
        messages: [question, waiting],
        failure: null,
        onRetry: vi.fn<() => void>(),
        onRegenerate: vi.fn<() => void>(),
        onAnswer,
      }
      const { rerender } = render(<ChatMessages {...props} status="ready" />)
      fireEvent.click(screen.getByText("sidePanel.chat.approval.allowOnce"))
      // The request that takes the answer fails before the turn goes on.
      rerender(<ChatMessages {...props} status="submitted" />)
      rerender(<ChatMessages {...props} status="error" />)

      fireEvent.click(screen.getByText("sidePanel.chat.approval.allowOnce"))
      expect(onAnswer).toHaveBeenCalledTimes(2)
    })

    it("cannot be answered while a turn runs", () => {
      const { onAnswer } = renderMessages({ messages: [question, waiting], status: "streaming" })
      fireEvent.click(screen.getByText("sidePanel.chat.approval.allowOnce"))
      expect(onAnswer).not.toHaveBeenCalled()
    })

    it("leaves a line for a call the user did not allow", () => {
      renderMessages({
        messages: [
          question,
          {
            ...waiting,
            metadata: { turn: { status: "done" } },
            parts: [
              { type: "step-start" },
              deleteCall("call_1", {
                state: "output-denied",
                approval: { id: "ap_1", approved: false },
              }),
            ],
          },
        ],
      })
      openSteps("sidePanel.chat.steps.countOne(1)")
      expect(
        screen.getByText(
          "sidePanel.chat.approval.declined(sidePanel.chat.approval.deleteNotesOther(2))",
        ),
      ).toBeInTheDocument()
    })

    // The background ends that answer as stopped, though the user pressed no Stop.
    it("does not say the user stopped an answer whose calls a new message declined", () => {
      renderMessages({
        messages: [
          question,
          {
            ...waiting,
            metadata: { turn: { status: "stopped" } },
            parts: [
              { type: "step-start" },
              { type: "text", text: "I will delete them.", state: "done" },
              deleteCall("call_1", {
                state: "output-denied",
                approval: { id: "ap_1", approved: false },
              }),
            ],
          },
          { id: "u2", role: "user", parts: [{ type: "text", text: "No, keep them." }] },
        ],
      })
      expect(screen.getByText("I will delete them.")).toBeInTheDocument()
      expect(screen.queryByText("sidePanel.chat.stopped")).toBeNull()
    })
  })
})
