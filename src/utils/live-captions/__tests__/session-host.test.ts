import type { LiveCaptionsEvent } from "../protocol"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createLiveCaptionsHost, WARM_MS } from "../session-host"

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
  closed = false
  close() {
    this.closed = true
  }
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
    await host.start({ tabId: 1, sessionTokens: ["a.b", "c.d"] }, source)

    FakeSocket.opened[0]!.dispatchEvent(new Event("open"))
    FakeSocket.opened[0]!.dispatchEvent(new Event("close"))
    await vi.runOnlyPendingTimersAsync()
    FakeSocket.opened[1]!.dispatchEvent(new Event("open"))

    for (const { sent, url } of FakeSocket.opened) {
      expect(sent).toEqual(['{"type":"auth","tokens":["a.b","c.d"]}'])
      expect(url.search).toBe("")
    }
    host.stop("replaced")
  })

  it("asks for the microphone to be recognized too", async () => {
    const host = createLiveCaptionsHost(() => {})
    const source = { start: async () => {}, stop: () => {} }
    await host.start({ tabId: 1, sessionTokens: [], translateTo: "zh", microphone: true }, source)
    expect(FakeSocket.opened[0]!.url.search).toBe("?translateTo=zh&microphone=1")
    host.stop("replaced")
  })

  it("stays muted in captions that replace the muted ones, and not after a stop", async () => {
    const host = createLiveCaptionsHost(() => {})
    const source = { start: async () => {}, stop: () => {} }
    const start = (tabId: number) =>
      host.start({ tabId, sessionTokens: [], translateTo: "zh", microphone: true }, source)
    await start(1)
    host.muteMicrophone(true)
    await start(2)
    expect(host.state()?.microphone).toBe("muted")
    host.stop("stopped")
    await start(1)
    expect(host.state()?.microphone).toBe("on")
    host.stop("replaced")
  })

  describe("ahead of a start", () => {
    const source = { start: async () => {}, stop: () => {} }
    const start = { sessionTokens: ["a.b"], translateTo: "zh" }
    const say = (socket: FakeSocket, message: object) =>
      socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }))

    it("starts on the connection it made, with what came on it meanwhile", async () => {
      const events: LiveCaptionsEvent[] = []
      const host = createLiveCaptionsHost((_tabId, event) => events.push(event))
      host.warm(start)
      host.warm(start)
      const [socket] = FakeSocket.opened
      socket!.dispatchEvent(new Event("open"))
      say(socket!, { type: "ready", remainingSec: 60, translates: true })

      await host.start({ tabId: 1, ...start }, source)
      await vi.advanceTimersByTimeAsync(WARM_MS)
      expect(FakeSocket.opened).toHaveLength(1)
      expect(socket!.url.searchParams.get("translateTo")).toBe("zh")
      expect(socket!.closed).toBe(false)
      expect(events).toContainEqual({ kind: "listening", resumed: false, translates: true })
      say(socket!, { type: "translation", text: "你好" })
      expect(events.at(-1)).toEqual({ kind: "translation", text: "你好" })

      host.warm({ sessionTokens: ["c.d"] })
      expect(FakeSocket.opened).toHaveLength(1)
      host.stop("replaced")
    })

    it("connects anew for another account or language, or after the connection was lost", async () => {
      const host = createLiveCaptionsHost(() => {})
      host.warm(start)
      await host.start({ tabId: 1, ...start, translateTo: "ja" }, source)
      expect(FakeSocket.opened[0]!.closed).toBe(true)
      expect(FakeSocket.opened).toHaveLength(2)
      host.stop("replaced")

      host.warm(start)
      FakeSocket.opened[2]!.dispatchEvent(new Event("close"))
      await host.start({ tabId: 1, ...start }, source)
      expect(FakeSocket.opened).toHaveLength(4)
      host.stop("replaced")
    })

    it("gives the connection up when no start comes", () => {
      const host = createLiveCaptionsHost(() => {})
      host.warm(start)
      vi.advanceTimersByTime(WARM_MS)
      expect(FakeSocket.opened[0]!.closed).toBe(true)
    })
  })
})
