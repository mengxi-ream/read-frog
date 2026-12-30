import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createLiveCaptionsHost } from "../session-host"

class FakeSocket extends EventTarget {
  static opened: FakeSocket[] = []
  sent: unknown[] = []
  constructor(readonly url: URL) {
    super()
    FakeSocket.opened.push(this)
  }
  send(data: unknown) {
    this.sent.push(data)
  }
  close() {}
}

beforeEach(() => {
  FakeSocket.opened = []
  vi.useFakeTimers()
  vi.stubGlobal("WebSocket", FakeSocket)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("createLiveCaptionsHost", () => {
  it("signs in with the first frame of every connection, and not in its address", async () => {
    const host = createLiveCaptionsHost(() => {})
    const source = { start: async () => {}, stop: () => {} }
    await host.start({ tabId: 1, language: "ja", sessionTokens: ["a.b", "c.d"] }, source)

    FakeSocket.opened[0]!.dispatchEvent(new Event("open"))
    FakeSocket.opened[0]!.dispatchEvent(new Event("close"))
    await vi.runOnlyPendingTimersAsync()
    FakeSocket.opened[1]!.dispatchEvent(new Event("open"))

    for (const { sent, url } of FakeSocket.opened) {
      expect(sent).toEqual(['{"type":"auth","tokens":["a.b","c.d"]}'])
      expect(url.search).toBe("?language=ja")
    }
    host.stop("replaced")
  })
})
