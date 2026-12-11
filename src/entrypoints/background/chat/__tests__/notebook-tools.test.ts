import type { ChatTool } from "@read-frog/api-contract"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toToolSet } from "../tools"

const mocks = vi.hoisted(() => ({
  list: vi.fn<
    (input?: undefined, options?: { signal?: AbortSignal }) => Promise<{ tools: unknown[] }>
  >(),
  call: vi.fn<(input: unknown, options?: unknown) => Promise<unknown>>(),
  cookies: vi.fn<() => Promise<{ value: string }[] | null>>(),
}))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: { chatTools: { list: mocks.list, call: mocks.call } },
}))

vi.mock("@/utils/auth/api-session", () => ({
  readApiSessionCookies: mocks.cookies,
  digestSessionCookies: async (cookies: { value: string }[]) =>
    cookies.map((cookie) => cookie.value).join(","),
}))

function tool(name: string, annotations: ChatTool["annotations"] = {}): ChatTool {
  return {
    name,
    title: name.replaceAll("_", " "),
    description: `Does ${name}.`,
    inputSchema: { type: "object", properties: {} },
    annotations,
  }
}

const SERVER_TOOLS = [
  tool("list_notes", { title: "List or search notes", readOnlyHint: true, destructiveHint: false }),
  tool("create_notes", { readOnlyHint: false, destructiveHint: false }),
  tool("update_notes", { readOnlyHint: false, destructiveHint: true }),
  tool("delete_notes", { readOnlyHint: false, destructiveHint: true }),
]

// The module keeps the list it was last given: each test starts without one.
async function load() {
  return await import("../notebook-tools")
}

const callOptions = { toolCallId: "call_1", messages: [], abortSignal: undefined } as never

/** A turn that nobody stops. */
const running = new AbortController().signal

/** A server that takes the request and never answers it. */
const neverAnswers = (_input?: undefined, options?: { signal?: AbortSignal }) =>
  new Promise<{ tools: unknown[] }>((_resolve, reject) => {
    options?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
  })

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  mocks.list.mockReset().mockResolvedValue({ tools: SERVER_TOOLS })
  mocks.call.mockReset()
  mocks.cookies.mockReset().mockResolvedValue([{ value: "session-a" }])
})

afterEach(() => {
  vi.useRealTimers()
})

describe("listNotebookTools", () => {
  it("offers every tool the server lists, the ones it marks destructive too", async () => {
    const { listNotebookTools } = await load()
    expect((await listNotebookTools(running))?.map(({ name }) => name)).toEqual([
      "list_notes",
      "create_notes",
      "update_notes",
      "delete_notes",
    ])
  })

  it("does not ask the server when nobody is signed in", async () => {
    mocks.cookies.mockResolvedValue([])
    const { listNotebookTools } = await load()
    expect(await listNotebookTools(running)).toEqual([])
    expect(mocks.list).not.toHaveBeenCalled()
  })

  it("asks when the session cookies cannot be read", async () => {
    mocks.cookies.mockResolvedValue(null)
    const { listNotebookTools } = await load()
    expect(await listNotebookTools(running)).toHaveLength(4)
  })

  it("uses the list it has for a while, so a conversation's tools stay the same", async () => {
    const { listNotebookTools } = await load()
    await listNotebookTools(running)
    await vi.advanceTimersByTimeAsync(9 * 60_000)
    await listNotebookTools(running)
    expect(mocks.list).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(2 * 60_000)
    await listNotebookTools(running)
    expect(mocks.list).toHaveBeenCalledTimes(2)
  })

  it("lists again for another account", async () => {
    const { listNotebookTools } = await load()
    await listNotebookTools(running)
    mocks.cookies.mockResolvedValue([{ value: "session-b" }])
    await listNotebookTools(running)
    expect(mocks.list).toHaveBeenCalledTimes(2)
  })

  // Null is not the empty list of somebody signed out: the turn tells the two apart.
  it("has no list when the listing fails, and asks again the next turn", async () => {
    mocks.list.mockRejectedValueOnce(new Error("offline"))
    const { listNotebookTools } = await load()
    expect(await listNotebookTools(running)).toBeNull()
    expect(await listNotebookTools(running)).toHaveLength(4)
  })

  // The turn waits for the list on every provider, the user's own too.
  it("does not hold a turn for a list that never comes, and asks again the next turn", async () => {
    mocks.list.mockImplementationOnce(neverAnswers)
    const { listNotebookTools } = await load()
    const listed = listNotebookTools(running)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await listed).toBeNull()
    expect(await listNotebookTools(running)).toHaveLength(4)
  })

  it("stops waiting for the list when the turn is stopped", async () => {
    mocks.list.mockImplementationOnce(neverAnswers)
    const turn = new AbortController()
    const { listNotebookTools } = await load()
    const listed = listNotebookTools(turn.signal)
    await vi.advanceTimersByTimeAsync(100)
    turn.abort()
    expect(await listed).toBeNull()
  })

  describe("with a list the account had before", () => {
    async function listedBefore() {
      const { listNotebookTools } = await load()
      await listNotebookTools(running)
      await vi.advanceTimersByTimeAsync(11 * 60_000)
      return listNotebookTools
    }

    it("uses that list when the listing fails, and asks again the next turn", async () => {
      const listNotebookTools = await listedBefore()
      mocks.list.mockRejectedValueOnce(new Error("offline"))

      expect(await listNotebookTools(running)).toHaveLength(4)
      expect(mocks.list).toHaveBeenCalledTimes(2)
      await listNotebookTools(running)
      expect(mocks.list).toHaveBeenCalledTimes(3)
    })

    it("uses that list when the list does not come in time", async () => {
      const listNotebookTools = await listedBefore()
      mocks.list.mockImplementationOnce(neverAnswers)

      const listed = listNotebookTools(running)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await listed).toHaveLength(4)
    })

    it("does not use it for another account", async () => {
      const listNotebookTools = await listedBefore()
      mocks.cookies.mockResolvedValue([{ value: "session-b" }])
      mocks.list.mockRejectedValueOnce(new Error("offline"))

      expect(await listNotebookTools(running)).toBeNull()
    })

    // The cookies are still there and the server no longer takes them.
    it("has no tools, and forgets that list, once the server says nobody is signed in", async () => {
      const listNotebookTools = await listedBefore()
      const unauthorized = Object.assign(new Error("Unauthorized"), { code: "UNAUTHORIZED" })
      mocks.list.mockRejectedValueOnce(unauthorized).mockRejectedValueOnce(new Error("offline"))

      expect(await listNotebookTools(running)).toEqual([])
      expect(await listNotebookTools(running)).toBeNull()
    })
  })

  it("has no tools, as for nobody signed in, when the server refuses the session", async () => {
    mocks.list.mockRejectedValueOnce(
      Object.assign(new Error("Unauthorized"), { code: "UNAUTHORIZED" }),
    )
    const { listNotebookTools } = await load()
    expect(await listNotebookTools(running)).toEqual([])
  })
})

describe("createNotebookTools", () => {
  const page = { title: " Goliath frog ", url: "https://example.com/frog?utm=1#size" }

  async function createTools(context: { page: typeof page | null } = { page }) {
    const { createNotebookTools } = await load()
    return toToolSet(createNotebookTools(SERVER_TOOLS.slice(0, 2), context), (output) => output)
  }

  it("names each tool as the server does, with its title for the panel", async () => {
    const tools = await createTools()
    expect(Object.keys(tools)).toEqual(["list_notes", "create_notes"])
    expect(tools.list_notes).toMatchObject({
      description: "Does list_notes.",
      title: "List or search notes",
    })
  })

  it("runs a call on the server, with the page the message came from as the notes' origin", async () => {
    mocks.call.mockResolvedValue({ content: [{ type: "text", text: '{"created":1}' }] })
    const tools = await createTools()
    const output = await tools.create_notes!.execute!({ rows: [] }, callOptions)

    expect(output).toEqual({ text: '{"created":1}' })
    const [input] = mocks.call.mock.calls[0]!
    expect(input).toMatchObject({
      name: "create_notes",
      arguments: { rows: [] },
      origin: { kind: "webpage", title: "Goliath frog" },
    })
    expect((input as { origin: { url: string } }).origin.url).toContain("https://example.com/frog")
  })

  // The server takes a call's arguments only as an object, and refuses any
  // other before the tool has seen them.
  it.each([[null], [[]], ["frog"]])(
    "runs a call that came with %j as its arguments as one with none",
    async (input) => {
      mocks.call.mockResolvedValue({ content: [{ type: "text", text: '{"notes":[]}' }] })
      const tools = await createTools()
      expect(await tools.list_notes!.execute!(input, callOptions)).toEqual({ text: '{"notes":[]}' })
      // An empty object matches anything in `toMatchObject`, `null` included.
      expect((mocks.call.mock.calls[0]![0] as { arguments: unknown }).arguments).toEqual({})
    },
  )

  it("names no origin for a message without a page, or a page that is not on the web", async () => {
    mocks.call.mockResolvedValue({ content: [] })
    for (const context of [
      { page: null },
      { page: { title: "Notes", url: "file:///notes.html" } },
    ]) {
      const tools = await createTools(context)
      await tools.create_notes!.execute!({}, callOptions)
      expect(mocks.call.mock.calls.at(-1)![0]).toMatchObject({ origin: undefined })
    }
  })

  it("gives the model the tool's own refusal as a failure it can read", async () => {
    mocks.call.mockResolvedValue({
      content: [{ type: "text", text: "Unknown notebase" }],
      isError: true,
    })
    const tools = await createTools()
    expect(await tools.list_notes!.execute!({}, callOptions)).toEqual({
      text: "Unknown notebase",
      isError: true,
    })
  })

  it("cuts a result too long to read at once, and says so", async () => {
    mocks.call.mockResolvedValue({ content: [{ type: "text", text: "n".repeat(50_000) }] })
    const tools = await createTools()
    const output = (await tools.list_notes!.execute!({}, callOptions)) as { text: string }
    expect(output.text.length).toBeLessThan(13_000)
    expect(output.text).toContain("Ask for fewer items at a time")
  })

  it("tells the model to ask for a sign-in when the session is gone", async () => {
    mocks.call.mockRejectedValue(Object.assign(new Error("Unauthorized"), { code: "UNAUTHORIZED" }))
    const tools = await createTools()
    const output = (await tools.list_notes!.execute!({}, callOptions)) as { text: string }
    expect(output).toMatchObject({ isError: true })
    expect(output.text).toContain("not signed in")
  })

  it("never throws at the model for a call that did not reach the server", async () => {
    mocks.call.mockRejectedValue(new Error("Failed to fetch"))
    const tools = await createTools()
    const output = (await tools.list_notes!.execute!({}, callOptions)) as { text: string }
    expect(output).toMatchObject({ isError: true })
    expect(output.text).toContain("did not reach")
  })

  // The turn's tools answer such a call as one that was stopped (`toToolSet`).
  it("lets a stopped turn's call end as stopped", async () => {
    const abort = new AbortController()
    abort.abort()
    mocks.call.mockRejectedValue(new DOMException("stopped", "AbortError"))
    const { createNotebookTools } = await load()
    const [listNotes] = createNotebookTools(SERVER_TOOLS.slice(0, 2), { page })
    await expect(listNotes!.run({}, { abortSignal: abort.signal })).rejects.toThrow("stopped")
  })
})
