import type { ConnectedAppsConfig } from "@/types/config/connected-apps"
import { ORPCError } from "@orpc/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MAIMEMO_API_BASE } from "@/utils/connected-apps/maimemo/client"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { captureLogs, logRecord } from "@/utils/logging/testing"

interface AccessTokenAnswer {
  accessToken: string
  expiresAt: Date
  scopes: string[]
}

const mocks = vi.hoisted(() => ({
  connectedApps: null as ConnectedAppsConfig | null,
  accessToken: vi.fn<(input: { rejectedAccessToken?: string }) => Promise<AccessTokenAnswer>>(),
  disconnect: vi.fn<(input: Record<string, never>) => Promise<unknown>>(),
}))

vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: async () =>
    mocks.connectedApps ? { ...DEFAULT_CONFIG, connectedApps: mocks.connectedApps } : null,
}))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: {
    maimemoConnection: { accessToken: mocks.accessToken, disconnect: mocks.disconnect },
  },
}))

const {
  disconnectMaimemo,
  forgetMaimemoToken,
  probeConnectedApp,
  queryConnectedApp,
  saveToConnectedApp,
} = await import("../connected-apps")

function answer(body: unknown, status = 200): Response {
  // Not `new Response(…)`: the test setup's TextEncoder does not write UTF-8.
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

const maimemoOk = (data: unknown) => answer({ success: true, data, errors: [] })
const maimemoUnauthorized = () =>
  answer(
    { errors: [{ code: "common_unauthorized", msg: "Authorization failed" }], success: false },
    401,
  )

/** What the account hands out: good for an hour unless said otherwise. */
function token(accessToken: string, expiresInMs = 60 * 60_000): AccessTokenAnswer {
  return {
    accessToken,
    expiresAt: new Date(Date.now() + expiresInMs),
    scopes: ["openid", "offline_access", "open.memo.content"],
  }
}

const bearer = (init: RequestInit | undefined) =>
  (init?.headers as Record<string, string> | undefined)?.Authorization

/** A Maimemo with one notepad that keeps what is written to it, answering slowly. */
function fakeMaimemoWithNotepad(title: string, accepts = (_bearer?: string) => true) {
  let content = ""
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    if (!accepts(bearer(init))) return maimemoUnauthorized()
    const path = (input as string).slice(MAIMEMO_API_BASE.length)
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(init.body as string) : undefined
    await new Promise((resolve) => setTimeout(resolve, 5))
    if (path === "/memo/vocabulary/query") {
      return maimemoOk({
        voc: body.spellings.map((spelling: string) => ({ id: spelling, spelling })),
      })
    }
    const notepad = () => ({
      id: "np",
      status: "UNPUBLISHED",
      title,
      brief: "",
      tags: [],
      content,
      list: content
        .split("\n")
        .filter((line) => line && !line.startsWith("#"))
        .map((word) => ({ type: "WORD", data: { word } })),
    })
    if (path.startsWith("/memo/notepads?")) return maimemoOk({ notepads: [notepad()] })
    if (method === "GET" && path === "/memo/notepads/np") return maimemoOk({ notepad: notepad() })
    if (method === "POST" && path === "/memo/notepads/np") {
      content = body.notepad.content
      return maimemoOk({ notepad: notepad() })
    }
    throw new Error(`unexpected ${method} ${path}`)
  })
  return { fetch, content: () => content }
}

const saveWord = (word: string, notepadTitle = "Read Frog") =>
  saveToConnectedApp({ app: "maimemo", notepadTitle, notepadBrief: "", words: [word] })

describe("connected apps in the background", () => {
  beforeEach(() => {
    mocks.connectedApps = structuredClone(DEFAULT_CONFIG.connectedApps)
    mocks.accessToken.mockReset()
    mocks.disconnect.mockReset()
    forgetMaimemoToken()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("asks to connect an Anki that is not, without calling it", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal("fetch", fetch)

    await expect(
      saveToConnectedApp({
        app: "anki",
        deckName: "Read Frog",
        modelName: "Read Frog · Dictionary",
        requiredFields: ["Term"],
        notes: [{ fields: { Term: "apple" } }],
      }),
    ).resolves.toEqual({ ok: false, error: { kind: "needs_setup", reason: "not_connected" } })
    expect(fetch).not.toHaveBeenCalled()
  })

  it("calls AnkiConnect at the stored address, with the stored key", async () => {
    mocks.connectedApps!.anki = { connected: true, url: "http://127.0.0.1:9999", secretKey: "k" }
    const fetch = vi.fn<typeof globalThis.fetch>(async () => answer({ result: ["Default"] }))
    vi.stubGlobal("fetch", fetch)

    await expect(queryConnectedApp({ app: "anki", query: "decks" })).resolves.toEqual({
      ok: true,
      names: ["Default"],
    })
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:9999",
      expect.objectContaining({ method: "POST", credentials: "omit" }),
    )
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toEqual({
      action: "deckNames",
      version: 6,
      key: "k",
    })
  })

  it("says a stopped Anki is not running, and says so to a probe too", async () => {
    mocks.connectedApps!.anki.connected = true
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof globalThis.fetch>(async () => {
        throw new TypeError("Failed to fetch")
      }),
    )

    await expect(
      saveToConnectedApp({
        app: "anki",
        deckName: "Read Frog",
        modelName: "Basic",
        requiredFields: ["Front"],
        notes: [{ fields: { Front: "apple" } }],
      }),
    ).resolves.toMatchObject({ ok: false, error: { kind: "unavailable", reason: "not_running" } })
    await expect(
      probeConnectedApp({ app: "anki", url: "http://127.0.0.1:8765" }),
    ).resolves.toMatchObject({ ok: false, error: { kind: "unavailable", reason: "not_running" } })
  })

  it("saves to one notepad one save at a time, so no word is lost", async () => {
    mocks.accessToken.mockResolvedValue(token("tok"))
    const maimemo = fakeMaimemoWithNotepad("Queue test")
    vi.stubGlobal("fetch", maimemo.fetch)

    const saves = ["apple", "banana", "cherry"].map((word) => saveWord(word, "Queue test"))

    for (const result of await Promise.all(saves)) {
      expect(result).toEqual({ ok: true, saved: 1, duplicates: 0 })
    }
    const words = maimemo
      .content()
      .split("\n")
      .filter((line) => !line.startsWith("#"))
    expect(words).toEqual(["apple", "banana", "cherry"])
  })

  it("logs a failed save's status and Maimemo's code, not the word", async () => {
    mocks.accessToken.mockResolvedValue(token("tok"))
    const forbidden = {
      errors: [
        {
          code: "common_permission_denied",
          msg: "Permission denied",
          info: "request origin not match to application homepage_url",
        },
      ],
      success: false,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof globalThis.fetch>(async () => answer(forbidden, 403)),
    )
    const logs = captureLogs()

    await expect(saveWord("serendipity")).resolves.toMatchObject({
      ok: false,
      error: { kind: "rejected", reason: "permission_denied", status: 403 },
    })
    expect(logs).toContainEqual(
      logRecord("warn", "Save to connected app failed", {
        app: "maimemo",
        kind: "rejected",
        reason: "permission_denied",
        status: 403,
        code: "common_permission_denied",
      }),
    )
    expect(JSON.stringify(logs)).not.toContain("serendipity")
  })

  describe("the rule that takes the Origin off the calls to Maimemo", () => {
    /** The background as a new service worker loads it, with the browser setting rules as `update` does. */
    async function freshBackground(update: () => Promise<void>) {
      vi.resetModules()
      const { fakeBrowser } = await import("wxt/testing/fake-browser")
      const setRules = vi
        .spyOn(fakeBrowser.declarativeNetRequest, "updateSessionRules")
        .mockImplementation(update)
      const background = await import("../connected-apps")
      const logging = await import("@/utils/logging/testing")
      return {
        background,
        setRules,
        logs: logging.captureLogs(),
        extensionHost: new URL(fakeBrowser.runtime.getURL("/")).host,
      }
    }

    const saveWith = (
      background: { saveToConnectedApp: typeof saveToConnectedApp },
      word: string,
    ) =>
      background.saveToConnectedApp({
        app: "maimemo",
        notepadTitle: "Read Frog",
        notepadBrief: "",
        words: [word],
      })

    it("is set once per worker, before its first call, for this extension's calls to the API only", async () => {
      const { background, setRules, extensionHost } = await freshBackground(async () => {})
      mocks.accessToken.mockResolvedValue(token("tok"))
      const maimemo = fakeMaimemoWithNotepad("Read Frog")
      vi.stubGlobal("fetch", maimemo.fetch)

      await expect(saveWith(background, "apple")).resolves.toMatchObject({ ok: true })
      await expect(saveWith(background, "banana")).resolves.toMatchObject({ ok: true })

      expect(setRules).toHaveBeenCalledOnce()
      expect(setRules).toHaveBeenCalledWith({
        removeRuleIds: [1],
        addRules: [
          {
            id: 1,
            action: {
              type: "modifyHeaders",
              requestHeaders: [{ header: "origin", operation: "remove" }],
            },
            condition: {
              urlFilter: `|${MAIMEMO_API_BASE}/`,
              initiatorDomains: [extensionHost],
              resourceTypes: ["xmlhttprequest"],
            },
          },
        ],
      })
      expect(setRules.mock.invocationCallOrder[0]).toBeLessThan(
        maimemo.fetch.mock.invocationCallOrder[0]!,
      )
    })

    it("doesn't hold a call back when it can't be set, and is tried again on the next", async () => {
      let refuse = true
      const { background, setRules, logs } = await freshBackground(async () => {
        if (!refuse) return
        refuse = false
        throw new Error("too many rules")
      })
      mocks.accessToken.mockResolvedValue(token("tok"))
      vi.stubGlobal("fetch", fakeMaimemoWithNotepad("Read Frog").fetch)

      await expect(saveWith(background, "apple")).resolves.toMatchObject({ ok: true })
      await expect(saveWith(background, "banana")).resolves.toMatchObject({ ok: true })

      expect(setRules).toHaveBeenCalledTimes(2)
      expect(logs).toContainEqual(
        logRecord("warn", "Maimemo's origin rule was not set", { message: "too many rules" }),
      )
    })
  })

  describe("Maimemo's access token, from the reader's account", () => {
    it("is asked for once and sent to Maimemo, until a minute before it expires", async () => {
      mocks.accessToken.mockResolvedValue(token("tok"))
      const maimemo = fakeMaimemoWithNotepad("Read Frog")
      vi.stubGlobal("fetch", maimemo.fetch)

      await expect(saveWord("apple")).resolves.toMatchObject({ ok: true })
      await expect(saveWord("banana")).resolves.toMatchObject({ ok: true })

      expect(mocks.accessToken).toHaveBeenCalledOnce()
      expect(mocks.accessToken).toHaveBeenCalledWith({})
      expect(maimemo.fetch.mock.calls.every(([, init]) => bearer(init) === "Bearer tok")).toBe(true)

      // One that expires within the minute serves its own save, not the next.
      forgetMaimemoToken()
      mocks.accessToken.mockReset()
      mocks.accessToken.mockResolvedValue(token("short", 30_000))
      await saveWord("cherry")
      await saveWord("durian")
      expect(mocks.accessToken).toHaveBeenCalledTimes(2)
    })

    it("is renewed once, with the token Maimemo refused, and the call sent again", async () => {
      mocks.accessToken.mockImplementation(async ({ rejectedAccessToken }) =>
        token(rejectedAccessToken === "old" ? "new" : "old"),
      )
      const maimemo = fakeMaimemoWithNotepad("Read Frog", (auth) => auth === "Bearer new")
      vi.stubGlobal("fetch", maimemo.fetch)

      await expect(saveWord("apple")).resolves.toEqual({ ok: true, saved: 1, duplicates: 0 })

      expect(mocks.accessToken.mock.calls.map(([input]) => input)).toEqual([
        {},
        { rejectedAccessToken: "old" },
      ])
      // The renewed token is the one held from now on.
      await saveWord("banana")
      expect(mocks.accessToken).toHaveBeenCalledTimes(2)
    })

    it("says to connect again when Maimemo refuses the renewed token too, and drops it", async () => {
      let issued = 0
      mocks.accessToken.mockImplementation(async () => token(`tok-${++issued}`))
      const maimemo = fakeMaimemoWithNotepad("Read Frog", () => false)
      vi.stubGlobal("fetch", maimemo.fetch)

      await expect(saveWord("apple")).resolves.toMatchObject({
        ok: false,
        error: { kind: "needs_setup", reason: "not_connected" },
      })
      expect(mocks.accessToken).toHaveBeenCalledTimes(2)
      expect(maimemo.fetch).toHaveBeenCalledTimes(2)

      // The next save asks the account again instead of sending a refused token.
      await saveWord("apple")
      expect(mocks.accessToken.mock.calls.map(([input]) => input)).toEqual([
        {},
        { rejectedAccessToken: "tok-1" },
        {},
        { rejectedAccessToken: "tok-3" },
      ])
    })

    it("turns the account's answers into what the reader can do, without calling Maimemo", async () => {
      const fetch = vi.fn<typeof globalThis.fetch>()
      vi.stubGlobal("fetch", fetch)

      mocks.accessToken.mockRejectedValue(new ORPCError("MAIMEMO_NOT_CONNECTED", { status: 409 }))
      await expect(saveWord("apple")).resolves.toEqual({
        ok: false,
        error: { kind: "needs_setup", reason: "not_connected" },
      })
      await expect(queryConnectedApp({ app: "maimemo", query: "notepads" })).resolves.toEqual({
        ok: false,
        error: { kind: "needs_setup", reason: "not_connected" },
      })

      // Signed out of Read Frog: no connection to use.
      mocks.accessToken.mockRejectedValue(new ORPCError("UNAUTHORIZED"))
      await expect(saveWord("apple")).resolves.toMatchObject({
        error: { kind: "needs_setup", reason: "not_connected" },
      })

      mocks.accessToken.mockRejectedValue(new ORPCError("MAIMEMO_UNAVAILABLE", { status: 503 }))
      await expect(saveWord("apple")).resolves.toMatchObject({
        error: { kind: "unavailable" },
      })

      // A connection made without the scope saving needs counts as none.
      mocks.accessToken.mockResolvedValue({ ...token("tok"), scopes: ["openid"] })
      await expect(saveWord("apple")).resolves.toMatchObject({
        error: { kind: "needs_setup", reason: "not_connected" },
      })
      expect(fetch).not.toHaveBeenCalled()
    })

    it("is forgotten on disconnecting, which the account does for every browser", async () => {
      mocks.accessToken.mockResolvedValue(token("tok"))
      mocks.disconnect.mockResolvedValue({ connected: false, connectedAt: null, scopes: [] })
      vi.stubGlobal("fetch", fakeMaimemoWithNotepad("Read Frog").fetch)
      await saveWord("apple")

      await expect(disconnectMaimemo()).resolves.toEqual({ ok: true })
      expect(mocks.disconnect).toHaveBeenCalledWith({})

      await saveWord("banana")
      expect(mocks.accessToken).toHaveBeenCalledTimes(2)
    })

    it("does not keep a token that was on its way when the reader signed out", async () => {
      let answerOldAccount = (_answer: AccessTokenAnswer) => {}
      mocks.accessToken.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerOldAccount = resolve
          }),
      )
      mocks.accessToken.mockResolvedValue(token("new-account"))
      const maimemo = fakeMaimemoWithNotepad("Read Frog")
      vi.stubGlobal("fetch", maimemo.fetch)

      const started = saveWord("apple")
      await vi.waitFor(() => expect(mocks.accessToken).toHaveBeenCalledOnce())
      forgetMaimemoToken()
      answerOldAccount(token("old-account"))
      await started

      await saveWord("banana")
      expect(mocks.accessToken).toHaveBeenCalledTimes(2)
      expect(bearer(maimemo.fetch.mock.calls.at(-1)?.[1])).toBe("Bearer new-account")
    })

    it("says when the account could not be reached to disconnect", async () => {
      mocks.disconnect.mockRejectedValue(new TypeError("Failed to fetch"))

      await expect(disconnectMaimemo()).resolves.toMatchObject({
        ok: false,
        error: { kind: "unavailable" },
      })
    })
  })
})
