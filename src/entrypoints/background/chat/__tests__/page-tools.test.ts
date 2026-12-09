import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"

const callOptions = { toolCallId: "call_1", messages: [], abortSignal: undefined } as never

const PAGE = {
  title: "Goliath frog",
  url: "https://example.com/frog",
  markdown: "# Goliath frog\n\nThe goliath frog is the largest living frog.",
}

let tabUrl = PAGE.url
let executeScript: ReturnType<typeof vi.spyOn>

// The module keeps the pages it has read: each test starts with none.
async function readPage(tabId: number | null, input: Record<string, unknown> = {}) {
  const { createPageTools } = await import("../page-tools")
  const tools = createPageTools({ tabId })
  return (await tools.read_page!.execute!(input, callOptions)) as {
    text: string
    isError?: boolean
  }
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  tabUrl = PAGE.url
  vi.spyOn(browser.tabs, "get").mockImplementation(async (id) => ({ id, url: tabUrl }) as never)
  executeScript = vi
    .spyOn(browser.scripting, "executeScript")
    .mockImplementation(async () => [{ result: { ...PAGE, url: tabUrl } }] as never)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("read_page", () => {
  it("reads the tab the message is about, by running the reader in it", async () => {
    const output = await readPage(7)
    expect(output.isError).toBeUndefined()
    expect(output.text).toContain("The goliath frog is the largest living frog.")
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: ["/chat-page-reader.js"],
    })
  })

  it("does not read a page again for the model's next part or search", async () => {
    await readPage(7)
    await readPage(7, { find: "largest" })
    expect(executeScript).toHaveBeenCalledTimes(1)
  })

  it("reads again once the tab is on another page, or the page was read a while ago", async () => {
    await readPage(7)
    tabUrl = "https://example.com/toad"
    await readPage(7)
    expect(executeScript).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(6 * 60_000)
    await readPage(7)
    expect(executeScript).toHaveBeenCalledTimes(3)
  })

  it("tells the model there is no page when the message came without one", async () => {
    const output = await readPage(null)
    expect(output).toMatchObject({ isError: true })
    expect(output.text).toContain("did not come with a page")
    expect(executeScript).not.toHaveBeenCalled()
  })

  it("tells the model the page cannot be read, without failing the turn", async () => {
    executeScript.mockRejectedValue(new Error("Cannot access a chrome:// URL"))
    const output = await readPage(7)
    expect(output).toMatchObject({ isError: true })
    expect(output.text).toContain("cannot be read")
  })

  it("takes a page that returned nothing as unreadable", async () => {
    executeScript.mockResolvedValue([{ result: undefined }] as never)
    expect(await readPage(7)).toMatchObject({ isError: true })
  })
})
