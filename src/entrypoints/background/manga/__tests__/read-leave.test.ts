import type { Browser } from "#imports"
import type { MangaReadRequest } from "@/utils/manga/protocol"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { MANGA_READ_PORT_NAME } from "@/utils/manga/protocol"
import { dispatchMangaReadPort, READ_LEAVE_MS } from "../read-leave"

const PICTURE = "https://img.manga.example/c1/1.jpg"
const PAGE = "https://www.manga.example"

interface Rule {
  id: number
  condition: object
  action: object
}

/** The rules that stand. */
let rules: Rule[] = []

const updateSessionRules = vi.fn<
  (update: { removeRuleIds?: number[]; addRules?: Rule[] }) => Promise<void>
>(async ({ removeRuleIds = [], addRules = [] }) => {
  rules = [...rules.filter(({ id }) => !removeRuleIds.includes(id)), ...addRules]
})

/** Closes the ports the test opened. */
let closePorts: (() => void)[] = []

/** A page's port, as the content script opens it. */
function connect(tab: { id?: number } | undefined = { id: 7 }) {
  const onMessage: ((message: MangaReadRequest) => void)[] = []
  const onDisconnect: (() => void)[] = []
  const answers: unknown[] = []
  const port = {
    name: MANGA_READ_PORT_NAME,
    sender: { tab },
    onMessage: { addListener: (listener: (typeof onMessage)[0]) => onMessage.push(listener) },
    onDisconnect: { addListener: (listener: () => void) => onDisconnect.push(listener) },
    postMessage: (answer: unknown) => answers.push(answer),
  }
  expect(dispatchMangaReadPort(port as unknown as Browser.runtime.Port)).toBe(true)
  const close = () => {
    for (const listener of onDisconnect) listener()
  }
  closePorts.push(close)
  return {
    answers,
    ask: (url = PICTURE, page = PAGE) => {
      for (const listener of onMessage) listener({ url, page })
    },
    close,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  rules = []
  closePorts = []
  updateSessionRules.mockClear()
  Object.defineProperty(browser, "declarativeNetRequest", {
    configurable: true,
    value: { updateSessionRules, getSessionRules: async () => rules },
  })
})

afterEach(async () => {
  for (const close of closePorts) close()
  // The rules are taken back before the API goes.
  await vi.advanceTimersByTimeAsync(0)
  const timersLeft = vi.getTimerCount()
  vi.useRealTimers()
  Reflect.deleteProperty(browser, "declarativeNetRequest")
  if (timersLeft > 0) throw new Error(`The test left ${timersLeft} timer(s) running`)
})

describe("a page that asks to read its picture", () => {
  it("may read that one, in its tab, and nobody else may", async () => {
    const page = connect()
    page.ask()
    await vi.waitFor(() => expect(page.answers).toEqual([true]))
    expect(rules).toEqual([
      {
        id: expect.any(Number),
        priority: 1,
        action: {
          type: "modifyHeaders",
          responseHeaders: [
            { header: "access-control-allow-origin", operation: "set", value: PAGE },
            { header: "access-control-allow-credentials", operation: "set", value: "true" },
            { header: "cache-control", operation: "set", value: "no-store" },
          ],
        },
        condition: {
          urlFilter: `|${PICTURE}|`,
          isUrlFilterCaseSensitive: true,
          requestMethods: ["get"],
          resourceTypes: ["xmlhttprequest"],
          tabIds: [7],
          initiatorDomains: ["www.manga.example"],
          domainType: "firstParty",
        },
      },
    ])
  })

  it("may until it closes the port, or is closed itself", async () => {
    const [first, second] = [connect(), connect()]
    first.ask()
    second.ask("https://img.manga.example/c1/2.jpg")
    await vi.waitFor(() => expect(rules).toHaveLength(2))
    first.close()
    await vi.waitFor(() => expect(rules).toHaveLength(1))
    expect(rules[0]!.condition).toMatchObject({ urlFilter: "|https://img.manga.example/c1/2.jpg|" })
  })

  it("may for a while only, when it never closes the port", async () => {
    const page = connect()
    page.ask()
    await vi.advanceTimersByTimeAsync(READ_LEAVE_MS - 1)
    expect(rules).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(rules).toEqual([])
  })

  it("leaves no rule when it went away before it was set", async () => {
    const page = connect()
    page.ask()
    page.close()
    await vi.waitFor(() => expect(updateSessionRules).toHaveBeenCalledTimes(2))
    expect(rules).toEqual([])
  })
})

describe("no rule is set", () => {
  it.each([
    ["another site's picture", "https://img.pictures.example/1.jpg", PAGE],
    ["one in the reader's network", "http://192.168.1.1/1.jpg", PAGE],
    // They would let the page read other addresses as well.
    ["an address with a wildcard", "https://img.manga.example/*", PAGE],
    ["an address with a separator", "https://img.manga.example/1.jpg?^", PAGE],
    ["a picture without a server", "data:image/png;base64,AAAA", PAGE],
    ["a page without an origin", PICTURE, "null"],
  ])("for %s", async (_, url, origin) => {
    const page = connect()
    page.ask(url, origin)
    await vi.waitFor(() => expect(page.answers).toEqual([false]))
    expect(updateSessionRules).not.toHaveBeenCalled()
  })

  it("for a page in no tab, as it would go for every tab", async () => {
    const page = connect({})
    page.ask()
    await vi.waitFor(() => expect(page.answers).toEqual([false]))
    expect(updateSessionRules).not.toHaveBeenCalled()
  })

  it("where the browser has none", async () => {
    Reflect.deleteProperty(browser, "declarativeNetRequest")
    const page = connect()
    page.ask()
    await vi.waitFor(() => expect(page.answers).toEqual([false]))
  })

  it("where it refuses it", async () => {
    updateSessionRules.mockRejectedValueOnce(new Error("No permission"))
    const page = connect()
    page.ask()
    await vi.waitFor(() => expect(page.answers).toEqual([false]))
  })
})
