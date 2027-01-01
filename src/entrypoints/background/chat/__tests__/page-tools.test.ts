import type { ToolSet } from "ai"
import type { LanguageModelV4 } from "../hosted-model"
import { isStepCount, streamText } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { env } from "@/env"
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
    .mockImplementation(async () => [{ frameId: 0, result: { ...PAGE, url: tabUrl } }] as never)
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
    executeScript.mockImplementation(async () => [{ frameId: 0, result: PAGE }] as never)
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
    // Nothing to read, which the panel shows as such and not as a failure.
    expect(output).toMatchObject({ isError: true, outcome: "empty" })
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
    executeScript.mockResolvedValue([{ frameId: 0, result: undefined }] as never)
    expect(await read(turnTools(7))).toMatchObject({ isError: true })
  })

  // The readfrog.app ebook reader shows the book in frames of its page: the page
  // itself has only the reader's controls.
  describe("on the ebook reader's page", () => {
    const READER = `${env.WXT_OFFICIAL_SITE_ORIGINS[0]}/en/ebooks/c6dabd00-9d78-4757-a4b1-1f22a3025bf4`
    const READER_PAGE = {
      title: "Harbor Lights | Ebooks | Read Frog",
      url: READER,
      markdown: "Tip: turn pages with the ← and → arrow keys",
    }
    const SECTION = {
      title: "2 • The Lighthouse Method",
      url: "blob:https://www.readfrog.app/1b2c",
      markdown: "A lighthouse does not try to light the whole sea.\n\n## Step 1: Gather",
    }

    beforeEach(() => {
      tabUrl = READER
      // The reader frame round the book returns nothing, as any frame that is not a section does.
      executeScript.mockResolvedValue([
        { frameId: 0, result: READER_PAGE },
        { frameId: 4, result: null },
        { frameId: 9, result: SECTION },
      ] as never)
    })

    it("reads the chapter the reader has open, under its title and the book's", async () => {
      const output = await read(turnTools(7))
      expect(executeScript).toHaveBeenCalledWith({
        target: { tabId: 7, allFrames: true },
        files: ["/chat-page-reader.js"],
      })
      expect(output.isError).toBeUndefined()
      expect(output.text).toContain(
        "Title: 2 • The Lighthouse Method | Harbor Lights | Ebooks | Read Frog",
      )
      expect(output.text).toContain(`URL: ${READER}`)
      expect(output.text).toContain("A lighthouse does not try to light the whole sea.")
      expect(output.text).not.toContain("arrow keys")
    })

    it("reads the reader's page when the browser keeps the reader out of the book's frames", async () => {
      executeScript.mockResolvedValue([{ frameId: 0, result: READER_PAGE }] as never)
      const output = await read(turnTools(7))
      expect(output.text).toContain("Title: Harbor Lights | Ebooks | Read Frog")
      expect(output.text).toContain("arrow keys")
    })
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

describe("read_transcript", () => {
  const WATCH = "https://www.youtube.com/watch?v=frog"
  const VIDEO_ASKED_ABOUT = { title: "Goliath frogs - YouTube", url: WATCH }
  const READ = {
    status: "read",
    transcript: {
      title: "Goliath frogs - YouTube",
      url: WATCH,
      language: "en",
      lines: [
        { start: 0, end: 4000, text: "Welcome to the river." },
        { start: 60_000, end: 64_000, text: "The goliath frog is the largest frog alive." },
      ],
      position: { at: 62_000, playing: false },
    },
  }

  let frames: { frameId: number; url: string }[]
  /** What the reader returns in each frame, by frame id. */
  let reads: Record<number, unknown>
  /** Which frames a video is playing in, for the probe of several. */
  let playing: Set<number>

  async function transcript(tools: ToolSet, input: unknown = {}, abortSignal?: AbortSignal) {
    const options = { toolCallId: "call_1", messages: [], abortSignal } as never
    return (await tools.read_transcript!.execute!(input, options)) as {
      text: string
      isError?: boolean
    }
  }

  interface Injection {
    target: { frameIds?: number[] }
    files?: string[]
  }

  /** The frames the reader was run in, in order. */
  const readerRuns = () =>
    (executeScript.mock.calls as unknown as [Injection][])
      .map(([details]) => details)
      .filter((details) => details.files?.[0] === "/chat-video-reader.js")
      .map((details) => details.target.frameIds?.[0])

  beforeEach(() => {
    tabUrl = WATCH
    frames = [{ frameId: 0, url: WATCH }]
    reads = { 0: READ }
    playing = new Set()
    vi.spyOn(browser.webNavigation, "getAllFrames").mockImplementation(async () => frames as never)
    executeScript.mockImplementation(async (details: Injection) => {
      const ids = details.target.frameIds ?? [0]
      if (details.files?.[0] === "/chat-video-reader.js") {
        return [{ frameId: ids[0], result: reads[ids[0]!] }]
      }
      // The probe of which frame plays its video.
      return ids.map((frameId) => ({ frameId, result: playing.has(frameId) }))
    })
  })

  it("reads the video in the tab the message is about, as lines with their times and where the user is", async () => {
    const output = await transcript(turnTools(7))
    expect(output.isError).toBeUndefined()
    expect(output.text).toContain("[1:00] The goliath frog is the largest frog alive.")
    expect(output.text).toContain(
      "As of this call, the user is at 1:02 in the video, which is paused.",
    )
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 7, frameIds: [0] },
      files: ["/chat-video-reader.js"],
    })
  })

  it("reads a stretch of the video, and searches it, from one read of it", async () => {
    const tools = turnTools(7)
    const range = await transcript(tools, { from: "1:00", to: "1:30" })
    expect(range.text).toContain("between 1:00 and 1:30")
    expect(range.text).toContain("[1:00] The goliath frog")
    expect(range.text).not.toContain("Welcome to the river")
    expect((await transcript(tools, { find: "largest" })).text).toContain('matches "largest"')
    expect(readerRuns()).toEqual([0])
  })

  // A step's tool calls run at once: two readers in one player would each change its captions
  // and put them back under the other.
  it("runs one reader for calls made at once, and answers each from it", async () => {
    let finish!: () => void
    const reader = executeScript.getMockImplementation()!
    executeScript.mockImplementation(async (details: Injection) => {
      if (details.files) await new Promise<void>((resolve) => (finish = resolve))
      return reader(details)
    })
    const tools = turnTools(7)
    const whole = transcript(tools)
    const found = transcript(tools, { find: "goliath" })
    await vi.waitFor(() => expect(readerRuns()).toEqual([0]))
    finish()
    expect((await whole).text).toContain("Welcome to the river.")
    expect((await found).text).toContain('1 line said matches "goliath"')
    expect(readerRuns()).toEqual([0])
  })

  it("has a call made after another gave up wait on the read still running", async () => {
    vi.useFakeTimers()
    try {
      const reader = executeScript.getMockImplementation()!
      executeScript.mockImplementation(async (details: Injection) => {
        if (details.files) await new Promise((resolve) => setTimeout(resolve, 70_000))
        return reader(details)
      })
      const tools = turnTools(7)
      const first = transcript(tools)
      await vi.advanceTimersByTimeAsync(60_000)
      expect((await first).text).toContain("took too long to load")
      const again = transcript(tools)
      await vi.advanceTimersByTimeAsync(10_000)
      expect((await again).isError).toBeUndefined()
      expect(readerRuns()).toEqual([0])
    } finally {
      vi.useRealTimers()
    }
  })

  it("reads the video anew in the next turn", async () => {
    await transcript(turnTools(7))
    await transcript(turnTools(7))
    expect(readerRuns()).toEqual([0, 0])
  })

  // In an article or a post, a video plays in a frame from its site.
  it("reads the frame that plays a video on a site whose captions can be read, and nothing else", async () => {
    tabUrl = "https://example.com/news/frogs"
    frames = [
      { frameId: 0, url: tabUrl },
      { frameId: 4, url: "https://ads.example.net/slot" },
      { frameId: 9, url: "https://www.youtube-nocookie.com/embed/frog" },
    ]
    reads = { 9: READ }
    const output = await transcript(turnTools(7))
    expect(output.text).toContain("[0:00] Welcome to the river.")
    expect(readerRuns()).toEqual([9])
  })

  it("reads the video that is playing first, of several, and the next when one has none", async () => {
    tabUrl = "https://example.com/news/frogs"
    frames = [
      { frameId: 0, url: tabUrl },
      { frameId: 3, url: "https://www.youtube.com/embed/toad" },
      { frameId: 5, url: "https://www.youtube.com/embed/frog" },
      { frameId: 8, url: "https://www.youtube.com/embed/newt" },
    ]
    playing = new Set([8])
    reads = { 3: READ, 5: READ, 8: { status: "no-video" } }
    expect((await transcript(turnTools(7))).isError).toBeUndefined()
    expect(readerRuns()).toEqual([8, 3])
  })

  // The tool is on every page, so the model can be told there is nothing to read.
  it("says a page with no video has none, without running anything in it", async () => {
    tabUrl = "https://example.com/frog"
    frames = [{ frameId: 0, url: tabUrl }]
    const output = await transcript(turnTools(7))
    expect(output).toMatchObject({ isError: true, outcome: "empty" })
    expect(output.text).toContain("This page has no video whose transcript can be read")
    expect(output.text).toContain("use read_page")
    expect(executeScript).not.toHaveBeenCalled()
  })

  it("says so when a video site's page plays no video", async () => {
    tabUrl = "https://www.youtube.com/"
    frames = [{ frameId: 0, url: tabUrl }]
    reads = { 0: { status: "no-video" } }
    expect((await transcript(turnTools(7))).text).toContain("This page has no video")
  })

  it("says a video with no captions has no transcript, and not to guess", async () => {
    reads = { 0: { status: "no-captions", video: VIDEO_ASKED_ABOUT, aiSubtitles: "unavailable" } }
    const output = await transcript(turnTools(7))
    expect(output).toMatchObject({ isError: true, outcome: "empty" })
    expect(output.text).toContain("Video: Goliath frogs - YouTube")
    expect(output.text).toContain("This video has no captions")
    expect(output.text).toContain("do not guess")
    expect(output.text).not.toContain("AI subtitles")
  })

  it("says AI subtitles are being made, which is no failure, and reads again on the next call", async () => {
    reads = { 0: { status: "no-captions", video: VIDEO_ASKED_ABOUT, aiSubtitles: "making" } }
    const tools = turnTools(7)
    const output = await transcript(tools)
    expect(output).toMatchObject({ outcome: "empty" })
    expect(output.text).toContain("is making AI subtitles for it now")
    expect(output.text).not.toContain("subtitles.requestAiSubtitles")
    reads = { 0: READ }
    expect((await transcript(tools)).isError).toBeUndefined()
  })

  it("does not send the user to ask again for AI subtitles that came back empty", async () => {
    reads = { 0: { status: "no-captions", video: VIDEO_ASKED_ABOUT, aiSubtitles: "no-speech" } }
    const { text } = await transcript(turnTools(7))
    expect(text).toContain("no speech was found in it")
    expect(text).not.toContain("subtitles.requestAiSubtitles")
  })

  it.each([
    ["in-player", false],
    ["no-player-button", true],
  ])(
    "says where the user, and only the user, can ask for AI subtitles (%s)",
    async (aiSubtitles, needsReload) => {
      reads = { 0: { status: "no-captions", video: VIDEO_ASKED_ABOUT, aiSubtitles } }
      const { text } = await transcript(turnTools(7))
      // The button's own label, which is in the user's language.
      expect(text).toContain('"subtitles.requestAiSubtitles"')
      expect(text).toContain("Pro or Ultra plan")
      expect(text).toContain("only the user can start them, not you")
      expect(text.includes("after a reload of the page")).toBe(needsReload)
    },
  )

  it("says why the captions could not be loaded, and reads again on the next call", async () => {
    reads = {
      0: { status: "failed", video: VIDEO_ASKED_ABOUT, message: "Fetching captions timed out" },
    }
    const tools = turnTools(7)
    const output = await transcript(tools)
    expect(output).toMatchObject({ isError: true })
    // A failure, which trying again may get past: not "found nothing".
    expect(output).not.toHaveProperty("outcome")
    expect(output.text).toContain("could not be loaded: Fetching captions timed out")
    reads = { 0: READ }
    expect((await transcript(tools)).isError).toBeUndefined()
    expect(readerRuns()).toEqual([0, 0])
  })

  it("says what keeps a video from being read yet, and reads again on the next call", async () => {
    reads = {
      0: { status: "not-ready", video: VIDEO_ASKED_ABOUT, message: "An ad is playing. Say so." },
    }
    const tools = turnTools(7)
    const output = await transcript(tools)
    expect(output).toEqual({
      text: "Video: Goliath frogs - YouTube\nURL: https://www.youtube.com/watch?v=frog\n\nAn ad is playing. Say so.",
      isError: true,
    })
    reads = { 0: READ }
    expect((await transcript(tools)).isError).toBeUndefined()
    expect(readerRuns()).toEqual([0, 0])
  })

  it("gives up waiting on a reader that does not answer, and on a call that is stopped", async () => {
    vi.useFakeTimers()
    try {
      executeScript.mockImplementation(() => new Promise(() => {}))
      const pending = transcript(turnTools(7))
      await vi.advanceTimersByTimeAsync(60_000)
      expect((await pending).text).toContain("took too long to load")

      const stop = new AbortController()
      const stopped = transcript(turnTools(7), {}, stop.signal)
      await vi.advanceTimersByTimeAsync(1)
      stop.abort()
      expect((await stopped).isError).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("tells the model there is no page when the message came without one", async () => {
    const output = await transcript(turnTools(null))
    expect(output.text).toContain("did not come with a page")
    expect(executeScript).not.toHaveBeenCalled()
  })

  it("tells the model the page cannot be read when the browser keeps the extension out", async () => {
    executeScript.mockRejectedValue(new Error("Cannot access contents of the page"))
    expect((await transcript(turnTools(7))).text).toContain("cannot be read")
  })

  it("goes on to the next frame when one cannot be read, and says so only when none could", async () => {
    frames = [
      { frameId: 0, url: "https://example.com/article" },
      { frameId: 3, url: "https://www.youtube.com/embed/frog" },
      { frameId: 5, url: "https://www.youtube.com/embed/toad" },
    ]
    playing = new Set([3])
    const reader = executeScript.getMockImplementation()!
    // The frame that played went away between finding the frames and reading them.
    executeScript.mockImplementation(async (details: Injection) => {
      if (details.files && details.target.frameIds?.[0] === 3) throw new Error("No frame with id 3")
      return reader(details)
    })
    reads = { 5: READ }
    expect((await transcript(turnTools(7))).isError).toBeUndefined()
    expect(readerRuns()).toEqual([3, 5])

    reads = { 5: { status: "no-video" } }
    expect((await transcript(turnTools(7))).text).toContain("cannot be read")
  })

  describe("for an answer that is started again", () => {
    it("reads the tab while it still plays the video the question was asked about", async () => {
      tabUrl = `${WATCH}#comments`
      expect((await transcript(turnTools(7, VIDEO_ASKED_ABOUT))).isError).toBeUndefined()
    })

    // YouTube moves to another video without loading a page: only the address changes.
    it("does not read another video of the same site as that one", async () => {
      tabUrl = "https://www.youtube.com/watch?v=toad"
      const output = await transcript(turnTools(7, VIDEO_ASKED_ABOUT))
      expect(output).toMatchObject({ isError: true })
      expect(output.text).toContain("no longer open")
      expect(executeScript).not.toHaveBeenCalled()
    })
  })
})

// A tool list that changed with the page would send a provider's cached prompt back to its start.
it("gives every turn the same tools, whatever page it is on", () => {
  const names = (tabId: number | null) =>
    createPageTools({ tabId, expected: null }).map((tool) => [tool.name, tool.effect])
  expect(names(7)).toEqual([
    ["read_page", "read"],
    ["read_transcript", "read"],
  ])
  expect(names(null)).toEqual(names(7))
})
