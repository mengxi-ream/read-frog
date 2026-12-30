import { CLIENT_CONTEXT_HEADER, ORPC_PREFIX } from "@read-frog/definitions"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { env } from "@/env"
import { isExtensionExperimentRunning } from "@/utils/experiments/extension-experiments"
import {
  EXPERIMENTS_ANSWER_LIFETIME_MS,
  EXPERIMENTS_RETRY_AFTER_MS,
  refreshExtensionExperiments,
} from "../extension-experiments"

const T0 = Date.UTC(2026, 11, 30)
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

beforeEach(() => {
  fakeBrowser.reset()
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("refreshExtensionExperiments", () => {
  it("asks our API, without credentials or an install ID", async () => {
    answerWith({ experiments: { "popup-mode-switch": true } })

    await refreshExtensionExperiments(T0)

    expect(await isExtensionExperimentRunning("popup-mode-switch")).toBe(true)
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

  it("asks again an hour after an answer, not before", async () => {
    answerWith({ experiments: {} })
    await refreshExtensionExperiments(T0)
    await refreshExtensionExperiments(T0 + EXPERIMENTS_ANSWER_LIFETIME_MS - 1)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await refreshExtensionExperiments(T0 + EXPERIMENTS_ANSWER_LIFETIME_MS)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("asks again a minute after an ask that got no answer, not before", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    await refreshExtensionExperiments(T0)
    answerWith({ experiments: { "popup-mode-switch": true } })

    await refreshExtensionExperiments(T0 + EXPERIMENTS_RETRY_AFTER_MS - 1)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await refreshExtensionExperiments(T0 + EXPERIMENTS_RETRY_AFTER_MS)
    expect(await isExtensionExperimentRunning("popup-mode-switch")).toBe(true)
  })

  it("asks again when the clock was set back", async () => {
    answerWith({ experiments: {} })
    await refreshExtensionExperiments(T0)

    await refreshExtensionExperiments(T0 - 1)

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("shares one request between asks that come in together", async () => {
    answerWith({ experiments: { "popup-mode-switch": true } })

    await Promise.all([refreshExtensionExperiments(T0), refreshExtensionExperiments(T0)])

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("hears that an experiment has stopped", async () => {
    answerWith({ experiments: { "popup-mode-switch": true } })
    await refreshExtensionExperiments(T0)

    answerWith({ experiments: { "popup-mode-switch": false } })
    await refreshExtensionExperiments(T0 + EXPERIMENTS_ANSWER_LIFETIME_MS)

    expect(await isExtensionExperimentRunning("popup-mode-switch")).toBe(false)
  })

  it.each<[string, () => void]>([
    ["is down", () => answerWith({ error: "down" }, 503)],
    ["can't be reached", () => fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))],
    ["leaves the experiment out", () => answerWith({ experiments: {} })],
    ["answers nonsense", () => answerWith({ experiments: { "popup-mode-switch": null } })],
  ])("keeps the last answer when the API %s", async (_, noAnswer) => {
    answerWith({ experiments: { "popup-mode-switch": true } })
    await refreshExtensionExperiments(T0)

    noAnswer()
    await refreshExtensionExperiments(T0 + EXPERIMENTS_ANSWER_LIFETIME_MS)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(await isExtensionExperimentRunning("popup-mode-switch")).toBe(true)
  })
})
