import { AUTH_BASE_PATH } from "@read-frog/definitions"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { browser } from "#imports"
import { proxyFetch } from "@/entrypoints/background/proxy-fetch"
import { env } from "@/env"
import { authClient } from "../auth-client"
import {
  listSignedInBrowsers,
  signOutOtherBrowsers,
  signOutSignedInBrowser,
} from "../signed-in-browsers"

// The extension's real path for these requests: authClient → backgroundFetch
// message → the background's proxy and its session cache → the API. Only the
// messaging hop and the API are stood in for.
const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (message: { data: unknown }) => unknown>(),
}))

vi.mock("@/utils/message", () => ({
  onMessage: (type: string, handler: (message: { data: unknown }) => unknown) => {
    handlers.set(type, handler)
  },
  sendMessage: async (type: string, data?: unknown) => {
    const handler = handlers.get(type)
    if (!handler) throw new Error(`No handler for ${type}`)
    return await handler({ data })
  },
}))

vi.mock("@/utils/auth/safari-session", () => ({
  fetchWithSessionToken: vi.fn<typeof fetch>(),
  onSessionCookiesChange: vi.fn<(listener: () => void) => void>(),
}))

vi.mock("@/entrypoints/background/difficult-words", () => ({
  clearDifficultWordsAccessCache: async () => {},
  noteDifficultWordsAccount: async () => {},
}))

vi.mock("@/entrypoints/background/config-sync", () => ({
  noteConfigSyncSessionChange: () => {},
}))

vi.mock("@/entrypoints/background/hosted-ai-status", () => ({
  clearHostedAiStatusCache: async () => {},
}))

const AUTH_URL = `${env.WXT_API_URL}${AUTH_BASE_PATH}`

/** The API's side: the account's sessions, and every request it was sent. */
function serveApi() {
  let sessions = [
    {
      id: "current",
      userAgent: "Mozilla/5.0 (Macintosh) Chrome/158.0.0.0 Safari/537.36",
      createdAt: "2026-11-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    },
    {
      id: "phone",
      userAgent: "Mozilla/5.0 (iPhone) Version/27.2 Mobile/15E148 Safari/604.1",
      createdAt: "2026-11-05T10:00:00.000Z",
      updatedAt: "2026-11-30T10:00:00.000Z",
    },
    {
      id: "laptop",
      userAgent: null,
      createdAt: "2026-11-10T10:00:00.000Z",
      updatedAt: "2026-11-20T10:00:00.000Z",
    },
  ]
  const requests: string[] = []

  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = new Request(input).url
      const method = init?.method ?? "GET"
      requests.push(`${method} ${url.replace(AUTH_URL, "")}`)

      if (url === `${AUTH_URL}/signed-in-browsers/list`) {
        return Response.json(sessions)
      }
      if (url === `${AUTH_URL}/signed-in-browsers/sign-out`) {
        const { id } = JSON.parse(init?.body as string) as { id: string }
        sessions = sessions.filter((session) => session.id !== id)
        return Response.json({ status: true })
      }
      if (url === `${AUTH_URL}/revoke-other-sessions`) {
        sessions = sessions.filter((session) => session.id === "current")
        return Response.json({ status: true })
      }
      return new Response(null, { status: 404 })
    }),
  )

  return { requests }
}

// Registered once: the background registers its handlers once per worker too.
let registered = false

async function setup() {
  fakeBrowser.reset()
  if (!registered) {
    registered = true
    browser.cookies.onChanged.addListener = vi.fn<(...args: unknown[]) => void>()
    browser.permissions.onAdded.addListener = vi.fn<(...args: unknown[]) => void>()
    proxyFetch()
  }
  const api = serveApi()
  return { api }
}

function ids(sessions: { id: string }[]) {
  return sessions.map((session) => session.id)
}

describe("signed-in browsers", () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  it("reads the list and its dates", async () => {
    await setup()

    const sessions = await listSignedInBrowsers()

    expect(ids(sessions)).toEqual(["current", "phone", "laptop"])
    expect(sessions[0]!.createdAt).toEqual(new Date("2026-11-01T10:00:00.000Z"))
    expect(sessions[2]!.userAgent).toBeNull()
  })

  it("never serves the list from the background's cache, so a sign-out shows at once", async () => {
    const { api } = await setup()

    expect(ids(await listSignedInBrowsers())).toEqual(["current", "phone", "laptop"])
    await signOutSignedInBrowser("phone")

    expect(ids(await listSignedInBrowsers())).toEqual(["current", "laptop"])
    expect(api.requests).toEqual([
      "GET /signed-in-browsers/list",
      "POST /signed-in-browsers/sign-out",
      "GET /signed-in-browsers/list",
    ])
  })

  it("shows only the current browser after signing out all the others", async () => {
    await setup()

    expect(ids(await listSignedInBrowsers())).toHaveLength(3)
    await signOutOtherBrowsers()

    expect(ids(await listSignedInBrowsers())).toEqual(["current"])
  })

  // Guards the tests above: through authClient's own fetch, the background
  // keeps the answer, and the same sign-out leaves it showing the old list.
  it("would show a stale list through the cached auth fetch", async () => {
    const { api } = await setup()
    const readCached = async () =>
      ids((await authClient.$fetch<{ id: string }[]>("/signed-in-browsers/list")).data ?? [])

    expect(await readCached()).toEqual(["current", "phone", "laptop"])
    await signOutSignedInBrowser("phone")

    expect(await readCached()).toEqual(["current", "phone", "laptop"])
    expect(api.requests).toEqual([
      "GET /signed-in-browsers/list",
      "POST /signed-in-browsers/sign-out",
    ])
  })

  it("throws what the API refuses with", async () => {
    await setup()
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json(
        { code: "CURRENT_BROWSER", message: "Use sign out for this browser" },
        { status: 400 },
      ),
    )

    await expect(signOutSignedInBrowser("current")).rejects.toThrow("Use sign out for this browser")
  })
})
