import type { ToolSet } from "ai"
import type { LanguageModelV4 } from "../hosted-model"
import { isStepCount, streamText } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { createPageTools } from "../page-tools"
import { toToolSet } from "../tools"

type StreamPart =
  Awaited<ReturnType<LanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer Part>
    ? Part
    : never

const callOptions = { toolCallId: "call_1", messages: [], abortSignal: undefined } as never

const PAGE = {
  title: "Goliath frog",
  url: "https://example.com/frog",
  markdown: "# Goliath frog\n\nThe goliath frog is the largest living frog.",
}
const ASKED_ABOUT = { title: PAGE.title, url: PAGE.url }

let tabUrl: string | null = PAGE.url
let executeScript: ReturnType<typeof vi.spyOn>

/** The tools of one turn: for a new message, or for an answer to `expected` that is started again. */
const turnTools = (tabId: number | null, expected: typeof ASKED_ABOUT | null = null) =>
  toToolSet(createPageTools({ tabId, expected }), (output) => output)

async function read(tools: ToolSet, input: unknown = {}) {
  return (await tools.read_page!.execute!(input, callOptions)) as {
    text: string
    isError?: boolean
  }
}

beforeEach(() => {
  tabUrl = PAGE.url
  vi.spyOn(browser.tabs, "get").mockImplementation(async (id) => {
    if (tabUrl === null) throw new Error(`No tab with id: ${id}.`)
    return { id, url: tabUrl } as never
  })
  executeScript = vi
    .spyOn(browser.scripting, "executeScript")
    .mockImplementation(async () => [{ result: { ...PAGE, url: tabUrl } }] as never)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("read_page", () => {
  it("reads the tab the message is about, by running the reader in it", async () => {
    const output = await read(turnTools(7))
    expect(output.isError).toBeUndefined()
    expect(output.text).toContain("The goliath frog is the largest living frog.")
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: ["/chat-page-reader.js"],
    })
  })

  it("does not read a page again for the model's next part or search", async () => {
    const tools = turnTools(7)
    await read(tools)
    await read(tools, { find: "largest" })
    expect(executeScript).toHaveBeenCalledTimes(1)
  })

  // Chrome keeps the text a link points at (`#:~:text=`) in the tab's address
  // and out of the page's own, so the two differ for as long as the tab is open.
  it("does not read a page again when it was opened by a link to a passage", async () => {
    tabUrl = `${PAGE.url}#:~:text=largest%20living%20frog`
    executeScript.mockImplementation(async () => [{ result: PAGE }] as never)
    const tools = turnTools(7)
    await read(tools)
    await read(tools, { find: "largest" })
    expect(executeScript).toHaveBeenCalledTimes(1)
  })

  it("reads again once the tab is on another page", async () => {
    const tools = turnTools(7)
    await read(tools)
    tabUrl = "https://example.com/toad"
    await read(tools)
    expect(executeScript).toHaveBeenCalledTimes(2)
  })

  // A page can change without its address: a feed, a form's result, "load more".
  it("reads the page anew in the next turn", async () => {
    await read(turnTools(7))
    await read(turnTools(7))
    expect(executeScript).toHaveBeenCalledTimes(2)
  })

  it("tells the model there is no page when the message came without one", async () => {
    const output = await read(turnTools(null))
    expect(output).toMatchObject({ isError: true })
    expect(output.text).toContain("did not come with a page")
    expect(executeScript).not.toHaveBeenCalled()
  })

  it("tells the model the page cannot be read, without failing the turn", async () => {
    executeScript.mockRejectedValue(new Error("Cannot access a chrome:// URL"))
    const output = await read(turnTools(7))
    expect(output).toMatchObject({ isError: true })
    expect(output.text).toContain("cannot be read")
  })

  it("takes a page that returned nothing as unreadable", async () => {
    executeScript.mockResolvedValue([{ result: undefined }] as never)
    expect(await read(turnTools(7))).toMatchObject({ isError: true })
  })

  // A call's input is the JSON its model wrote, which nothing holds to the
  // tool's schema.
  describe("for a call whose arguments are not as the tool asks for them", () => {
    it.each([[null], [[]], ["largest"]])(
      "reads the page for a call that came with %j as its arguments",
      async (input) => {
        const output = await read(turnTools(7), input)
        expect(output.isError).toBeUndefined()
        expect(output.text).toContain("The goliath frog is the largest living frog.")
      },
    )

    it.each([[7], [["largest", "living"]], [{ words: "largest" }]])(
      "reads the page, and does not say it cannot be read, when `find` is %j",
      async (find) => {
        const output = await read(turnTools(7), { find })
        expect(output.isError).toBeUndefined()
        expect(output.text).toContain("The goliath frog is the largest living frog.")
        expect(output.text).not.toContain("cannot be read")
      },
    )

    it("reads the page for a model that wrote `null` where a call's arguments go", async () => {
      const usage = {
        inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 1, text: 1, reasoning: undefined },
      }
      const steps: StreamPart[][] = [
        [
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: "null" },
          { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
        ],
        [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: "The goliath frog." },
          { type: "text-end", id: "t1" },
          { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
        ],
      ]
      const prompts: string[] = []
      const model = new MockLanguageModelV4({
        doStream: async ({ prompt }) => {
          prompts.push(JSON.stringify(prompt))
          const parts = steps[prompts.length - 1]!
          return {
            stream: new ReadableStream<StreamPart>({
              start(controller) {
                for (const part of parts) controller.enqueue(part)
                controller.close()
              },
            }),
          }
        },
      })

      const result = streamText({
        model,
        messages: [{ role: "user", content: "Which frog is the largest?" }],
        tools: turnTools(7),
        stopWhen: isStepCount(3),
        onError: () => {},
      })

      expect(await result.text).toBe("The goliath frog.")
      // What the model was sent of its call, in the step after it.
      expect(prompts[1]).toContain("The goliath frog is the largest living frog.")
      expect(prompts[1]).not.toContain("cannot be read")
    })
  })

  describe("for an answer that is started again", () => {
    it("reads the tab while it still shows the page the question was asked about", async () => {
      expect((await read(turnTools(7, ASKED_ABOUT))).isError).toBeUndefined()

      // Another place in the same page.
      tabUrl = `${PAGE.url}#habitat`
      expect((await read(turnTools(7, ASKED_ABOUT))).isError).toBeUndefined()
    })

    it("does not pass another page off as that one when the tab has moved on", async () => {
      tabUrl = "https://example.com/pricing"
      const output = await read(turnTools(7, ASKED_ABOUT))
      expect(output).toMatchObject({ isError: true })
      expect(output.text).toContain("no longer open")
      expect(executeScript).not.toHaveBeenCalled()
    })

    it("says the page is gone when its tab was closed", async () => {
      tabUrl = null
      const output = await read(turnTools(7, ASKED_ABOUT))
      expect(output).toMatchObject({ isError: true })
      expect(output.text).toContain("no longer open")
      expect(executeScript).not.toHaveBeenCalled()
    })
  })

  it("reads whatever a new message's tab shows, since the message was just sent from it", async () => {
    tabUrl = "https://example.com/frog?page=2"
    expect((await read(turnTools(7))).isError).toBeUndefined()
    expect(executeScript).toHaveBeenCalledTimes(1)
  })
})
