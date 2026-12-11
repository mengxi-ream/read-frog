import { CLIENT_CONTEXT_HEADER, ORPC_PREFIX } from "@read-frog/definitions"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { env } from "@/env"

const HOUR = 60 * 60 * 1000
const T0 = Date.UTC(2026, 11, 10, 2)
const fetchMock = vi.fn<typeof fetch>()

/** The API's answer as oRPC's RPC protocol carries it. */
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify({ json: body }), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function answerWith(body: unknown, status = 200) {
  fetchMock.mockImplementation(async () => respond(body, status))
}

async function load() {
  return import("../extension-experiments")
}

/** Waits for an ask started in the background to be stored. */
async function storedAnswer(experiment: string, expected: boolean | undefined) {
  await vi.waitFor(async () => {
    const state = await storage.getItem<{ running: Record<string, boolean> }>(
      "local:extensionExperiments",
    )
    expect(state?.running[experiment]).toBe(expected)
  })
}

beforeEach(() => {
  fakeBrowser.reset()
  vi.resetModules()
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("isExtensionExperimentRunning", () => {
  it("asks our API, without credentials or an install ID", async () => {
    answerWith({ experiments: { "subtitle-position": true } })
    const { isExtensionExperimentRunning } = await load()

    expect(await isExtensionExperimentRunning("subtitle-position", () => T0)).toBe(true)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [request, init] = fetchMock.mock.calls[0]!
    expect(request).toBeInstanceOf(Request)
    const { url, headers } = request as Request
    expect(url).toBe(`${env.WXT_API_URL}${ORPC_PREFIX}/extensionExperiment/status`)
    expect(init?.credentials).toBe("omit")
    expect(headers.get("x-orpc-source")).toBe("extension")
    for (const name of ["cookie", "authorization", CLIENT_CONTEXT_HEADER]) {
      expect(headers.has(name)).toBe(false)
    }
  })

  it("asks once in an hour, however often subtitles come on", async () => {
    answerWith({ experiments: { "subtitle-position": true } })
    const { isExtensionExperimentRunning } = await load()

    for (let minute = 0; minute < 50; minute++) {
      expect(
        await isExtensionExperimentRunning("subtitle-position", () => T0 + minute * 60_000),
      ).toBe(true)
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // An hour on, the answer from before serves while the API is asked again.
    expect(await isExtensionExperimentRunning("subtitle-position", () => T0 + HOUR)).toBe(true)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it("shares one request between asks that come in together", async () => {
    let answer: (response: Response) => void = () => {}
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    )
    const { isExtensionExperimentRunning } = await load()

    const asks = Array.from({ length: 5 }, () =>
      isExtensionExperimentRunning("subtitle-position", () => T0),
    )
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    answer(respond({ experiments: { "subtitle-position": true } }))

    expect(await Promise.all(asks)).toEqual([true, true, true, true, true])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("keeps the last answer when the API fails, leaves the experiment out or answers nonsense", async () => {
    const { isExtensionExperimentRunning } = await load()
    answerWith({ experiments: { "subtitle-position": true } })
    expect(await isExtensionExperimentRunning("subtitle-position", () => T0)).toBe(true)

    const noAnswers = [
      () => answerWith({ error: "down" }, 503),
      () => fetchMock.mockRejectedValue(new TypeError("Failed to fetch")),
      () => answerWith({ experiments: {} }),
      () => answerWith({ experiments: { "subtitle-position": null } }),
      () => answerWith({ "subtitle-position": false }),
    ]
    for (const [index, noAnswer] of noAnswers.entries()) {
      noAnswer()
      const now = T0 + (index + 1) * HOUR
      expect(await isExtensionExperimentRunning("subtitle-position", () => now)).toBe(true)
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(index + 2))
      expect(await isExtensionExperimentRunning("subtitle-position", () => now + 1)).toBe(true)
    }
  })

  it("takes a clear no for the next time subtitles come on", async () => {
    const { isExtensionExperimentRunning } = await load()
    answerWith({ experiments: { "subtitle-position": true } })
    expect(await isExtensionExperimentRunning("subtitle-position", () => T0)).toBe(true)

    answerWith({ experiments: { "subtitle-position": false } })
    // The answer from before serves now; the new one, the next time.
    expect(await isExtensionExperimentRunning("subtitle-position", () => T0 + HOUR)).toBe(true)
    await storedAnswer("subtitle-position", false)
    expect(await isExtensionExperimentRunning("subtitle-position", () => T0 + HOUR + 1)).toBe(false)
  })

  it("waits at most 1.5 s for the first answer it ever gets", async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(() => new Promise<Response>(() => {}))
    const { isExtensionExperimentRunning, FIRST_ANSWER_WAIT_MS } = await load()

    let settled = false
    const running = isExtensionExperimentRunning("subtitle-position", () => T0).then((value) => {
      settled = true
      return value
    })
    await vi.advanceTimersByTimeAsync(FIRST_ANSWER_WAIT_MS - 1)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await running).toBeUndefined()

    // An ask that never answered still counts: no second one inside the hour.
    expect(
      await isExtensionExperimentRunning("subtitle-position", () => T0 + 60_000),
    ).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("uses a first answer that comes in time", async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          setTimeout(resolve, 500, respond({ experiments: { "subtitle-position": true } }))
        }),
    )
    const { isExtensionExperimentRunning } = await load()

    const running = isExtensionExperimentRunning("subtitle-position", () => T0)
    await vi.advanceTimersByTimeAsync(500)
    expect(await running).toBe(true)
  })
})
