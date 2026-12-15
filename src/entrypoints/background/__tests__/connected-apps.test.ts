import type { ConnectedAppsConfig } from "@/types/config/connected-apps"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MAIMEMO_API_BASE } from "@/utils/connected-apps/maimemo/client"
import { DEFAULT_CONFIG } from "@/utils/constants/config"

const mocks = vi.hoisted(() => ({
  connectedApps: null as ConnectedAppsConfig | null,
}))

vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: async () =>
    mocks.connectedApps ? { ...DEFAULT_CONFIG, connectedApps: mocks.connectedApps } : null,
}))

const { probeConnectedApp, queryConnectedApp, saveToConnectedApp } =
  await import("../connected-apps")

function answer(body: unknown, status = 200): Response {
  // Not `new Response(…)`: the test setup's TextEncoder does not write UTF-8.
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

const maimemoOk = (data: unknown) => answer({ success: true, data, errors: [] })

/** A Maimemo with one notepad that keeps what is written to it, answering slowly. */
function fakeMaimemoWithNotepad(title: string) {
  let content = ""
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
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

describe("connected apps in the background", () => {
  beforeEach(() => {
    mocks.connectedApps = structuredClone(DEFAULT_CONFIG.connectedApps)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("asks to connect an app that is not, without calling it", async () => {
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
    await expect(
      saveToConnectedApp({
        app: "maimemo",
        notepadTitle: "Read Frog",
        notepadBrief: "",
        words: ["apple"],
      }),
    ).resolves.toEqual({ ok: false, error: { kind: "needs_setup", reason: "not_connected" } })
    await expect(queryConnectedApp({ app: "maimemo", query: "notepads" })).resolves.toMatchObject({
      ok: false,
    })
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
    mocks.connectedApps!.maimemo.token = "tok"
    const maimemo = fakeMaimemoWithNotepad("Queue test")
    vi.stubGlobal("fetch", maimemo.fetch)

    const saves = ["apple", "banana", "cherry"].map((word) =>
      saveToConnectedApp({
        app: "maimemo",
        notepadTitle: "Queue test",
        notepadBrief: "",
        words: [word],
      }),
    )

    for (const result of await Promise.all(saves)) {
      expect(result).toEqual({ ok: true, saved: 1, duplicates: 0 })
    }
    const words = maimemo
      .content()
      .split("\n")
      .filter((line) => !line.startsWith("#"))
    expect(words).toEqual(["apple", "banana", "cherry"])
  })
})
