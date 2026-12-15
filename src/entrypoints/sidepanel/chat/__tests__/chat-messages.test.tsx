// @vitest-environment jsdom

import type { ChatUIMessage } from "@/utils/chat/types"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { browser } from "#imports"
import { ChatMessages } from "../chat-messages"

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(type: string, data: unknown) => Promise<void>>(async () => {}),
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))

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
    ...overrides,
  }
  render(<ChatMessages {...props} />)
  return props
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

  it("shows an answer as what the model did, in order, and what it said", () => {
    renderMessages()
    expect(screen.getByText("thinking.complete")).toBeInTheDocument()
    expect(screen.getByText("sidePanel.chat.tools.searchedPage(ephemeral)")).toBeInTheDocument()
    // The server's titles are in English: a tool this version knows gets its own, a newer one the server's.
    expect(screen.getByText("sidePanel.chat.tools.notebook.createNotes")).toBeInTheDocument()
    expect(screen.queryByText("Create notes")).not.toBeInTheDocument()
    expect(screen.getByText("Merge notebases")).toBeInTheDocument()
    expect(screen.getByText("sidePanel.chat.compaction.summarized")).toBeInTheDocument()
    expect(screen.getByText("short-lived").tagName).toBe("STRONG")
    expect(screen.getByText("Claude Haiku 5.5")).toBeInTheDocument()
  })

  it("marks a tool call that failed, and one still running only while the answer is written", () => {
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
      />,
    )
    const status = (title: string) =>
      screen.getByText(title).closest('[data-slot="trace-line"]')?.getAttribute("data-status")
    expect(status("sidePanel.chat.tools.notebook.createNotes")).toBe("error")
    expect(status("sidePanel.chat.tools.readingPage")).toBe("running")
    unmount()

    // The turn was cut off: the call never got its result, and is not shown as running.
    renderMessages({ messages: [question, pending] })
    expect(status("sidePanel.chat.tools.readPage")).not.toBe("running")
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
    const line = screen.getByText("functions.read page").closest('[data-slot="trace-line"]')
    expect(line?.getAttribute("data-status")).toBe("error")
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
    expect(screen.getAllByText("sidePanel.chat.compaction.trimmed")).toHaveLength(1)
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
    expect(screen.getByText("sidePanel.chat.compaction.trimmed")).toBeInTheDocument()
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
      expect(screen.getByText("sidePanel.chat.tools.readSite(example.com)")).toBeInTheDocument()
      expect(
        screen.getByText("sidePanel.chat.tools.readSitePart(example.com,2)"),
      ).toBeInTheDocument()
      expect(
        screen.getByText("sidePanel.chat.tools.searchedSite(example.com,goliath)"),
      ).toBeInTheDocument()
    })

    it("says it is reading a page while it is, before its address has come in", () => {
      render(
        <ChatMessages
          messages={[
            question,
            answerWith(readUrl("w1", { url: "https://example.com/a" }), readUrl("w2", {})),
          ]}
          status="streaming"
          failure={null}
          onRetry={() => {}}
          onRegenerate={() => {}}
        />,
      )
      expect(screen.getByText("sidePanel.chat.tools.readingSite(example.com)")).toBeInTheDocument()
      expect(screen.getByText("sidePanel.chat.tools.readingWebPage")).toBeInTheDocument()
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
})
