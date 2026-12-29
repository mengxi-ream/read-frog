import type { Browser } from "#imports"
import type { ProxyRequest, ProxyResponse } from "@/types/proxy-fetch"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { browser } from "#imports"
import { env } from "@/env"
import { AUTH_CACHE_GROUP_KEY } from "@/utils/constants/proxy-fetch"
import { onMessage } from "@/utils/message"

vi.mock("@/utils/message", () => ({ onMessage: vi.fn<(...args: unknown[]) => void>() }))
vi.mock("../config-sync", () => ({ noteConfigSyncSessionChange: vi.fn<() => void>() }))
vi.mock("../connected-apps", () => ({ forgetMaimemoToken: vi.fn<() => void>() }))
vi.mock("../difficult-words", () => ({
  clearDifficultWordsSignedOut: vi.fn<() => Promise<void>>(async () => {}),
  noteDifficultWordsAccount: vi.fn<() => Promise<void>>(async () => {}),
}))
vi.mock("../hosted-ai-status", () => ({
  clearHostedAiStatusCache: vi.fn<() => Promise<void>>(async () => {}),
}))
vi.mock("../tts-synthesize", () => ({ clearTTSPlanCache: vi.fn<() => void>() }))

type CookieChangeListener = (changeInfo: Browser.cookies.CookieChangeInfo) => Promise<void>
type BackgroundFetch = (message: { data: ProxyRequest }) => Promise<ProxyResponse>

/** The background with its real cache; `answers` holds each request until the test answers it. */
async function setup() {
  const answers: Array<(body: string) => void> = []
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      () => new Promise((resolve) => answers.push((body) => resolve(new Response(body)))),
    ),
  )
  const addCookieListener = vi.fn<(listener: CookieChangeListener) => void>()
  browser.cookies.onChanged.addListener = addCookieListener
  browser.permissions.onAdded.addListener = vi.fn<(...args: unknown[]) => void>()

  const { proxyFetch } = await import("../proxy-fetch")
  proxyFetch()

  const handler = vi
    .mocked(onMessage)
    .mock.calls.findLast(([type]) => (type as string) === "backgroundFetch")![1] as unknown
  const getSession = async () => {
    const response = await (handler as BackgroundFetch)({
      data: {
        url: `${env.WXT_API_URL}/api/identity/get-session`,
        method: "GET",
        cacheConfig: { enabled: true, groupKey: AUTH_CACHE_GROUP_KEY },
      },
    })
    return response.body
  }
  const changeSessionCookie = async (value: string | null) => {
    await addCookieListener.mock.calls[0]![0]({
      cookie: {
        domain: `.${env.WXT_AUTH_COOKIE_DOMAINS[0]}`,
        name: "__Secure-better-auth.session_token",
        value: value ?? "",
      } as Browser.cookies.Cookie,
      removed: value === null,
      cause: value === null ? "expired_overwrite" : "explicit",
    })
  }
  return { answers, getSession, changeSessionCookie }
}

describe("the saved get-session answer", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    { change: "signing in", cookie: "token-1", before: "null", after: "a session" },
    { change: "signing out", cookie: null, before: "a session", after: "null" },
  ])("is not one asked for before $change", async ({ cookie, before, after }) => {
    const { answers, getSession, changeSessionCookie } = await setup()

    const early = getSession()
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    await changeSessionCookie(cookie)
    answers[0]!(before)
    expect(await early).toBe(before)

    const next = getSession()
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[1]!(after)
    expect(await next).toBe(after)

    // From the cache now, with no third request.
    expect(await getSession()).toBe(after)
    expect(answers).toHaveLength(2)
  })
})
