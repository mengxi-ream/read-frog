import type { PlayerFrameReport, PlayerPortMessage } from "@/utils/live-captions/player-port"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { browser } from "#imports"
import {
  createPlayerAudioSource,
  findPlayerFrame,
  LOOK_AGAIN_MS,
  LOST_FRAME_TIMEOUT_MS,
} from "../player-audio-source"

function createPort(frameId: number) {
  let onMessage: (message: PlayerPortMessage) => void
  let onDisconnect: () => void
  return {
    frameId,
    disconnect: vi.fn<() => void>(),
    onMessage: { addListener: (listener: typeof onMessage) => (onMessage = listener) },
    onDisconnect: { addListener: (listener: typeof onDisconnect) => (onDisconnect = listener) },
    receive: (message: PlayerPortMessage) => onMessage(message),
    drop: () => onDisconnect(),
  }
}

let frames: Record<number, PlayerFrameReport | null>
let ports: ReturnType<typeof createPort>[]
const latest = () => ports.at(-1)!
const onChunk = vi.fn<(chunk: ArrayBuffer) => void>()
const onEnded = vi.fn<(reason: string) => void>()

async function startIn(frameId: number) {
  const source = createPlayerAudioSource(1, frameId)
  const started = source.start({ onChunk, onEnded })
  latest().receive({ type: "started" })
  await started
  return source
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  fakeBrowser.reset()
  ports = []
  Object.assign(browser, {
    scripting: {
      executeScript: async () =>
        Object.entries(frames).map(([frameId, result]) => ({ frameId: Number(frameId), result })),
    },
  })
  Object.assign(browser.tabs, {
    connect: (_tabId: number, { frameId }: { frameId: number }) => {
      ports.push(createPort(frameId))
      return latest()
    },
  })
})
afterEach(() => vi.useRealTimers())

describe("findPlayerFrame", () => {
  it("prefers what is heard, then the larger player", async () => {
    frames = {
      0: { readiness: "muted", area: 900 },
      3: { readiness: "audible", area: 10 },
      4: { readiness: "audible", area: 20 },
      5: null,
    }
    expect(await findPlayerFrame(1)).toMatchObject({ frameId: 4 })
  })

  it("finds nothing in a tab without players", async () => {
    frames = { 0: null }
    expect(await findPlayerFrame(1)).toBeNull()
  })
})

describe("the player audio source", () => {
  it("passes chunks on until it is stopped", async () => {
    const source = await startIn(3)
    const pcm = new ArrayBuffer(2)
    latest().receive({ type: "chunk", pcm })
    source.stop()
    latest().receive({ type: "chunk", pcm })
    expect(onChunk.mock.calls).toEqual([[pcm]])
    expect(latest().disconnect).toHaveBeenCalledOnce()
  })

  it("rejects a start on protected content", async () => {
    const started = createPlayerAudioSource(1, 0).start({ onChunk, onEnded })
    latest().receive({ type: "failed", reason: "protected" })
    await expect(started).rejects.toMatchObject({ reason: "protected" })
    expect(onEnded).not.toHaveBeenCalled()
  })

  it("settles a start that is stopped halfway", async () => {
    const source = createPlayerAudioSource(1, 0)
    const started = source.start({ onChunk, onEnded })
    source.stop()
    await expect(started).resolves.toBeUndefined()
  })

  it("ends when the player turns out to be unreadable", async () => {
    await startIn(0)
    latest().receive({ type: "failed", reason: "silent_source" })
    expect(onEnded.mock.calls).toEqual([["silent_source"]])
  })

  it("moves to another frame that is heard once this one plays nothing", async () => {
    await startIn(0)
    frames = { 0: { readiness: "paused", area: 9 }, 3: { readiness: "audible", area: 1 } }
    latest().receive({ type: "playing", playing: false })
    await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
    expect(ports.map((port) => port.frameId)).toEqual([0, 3])
    expect(ports[0]!.disconnect).toHaveBeenCalledOnce()
  })

  it("stays with a player that is only paused", async () => {
    await startIn(0)
    frames = { 0: { readiness: "paused", area: 9 }, 3: { readiness: "muted", area: 99 } }
    latest().receive({ type: "playing", playing: false })
    await vi.advanceTimersByTimeAsync(LOST_FRAME_TIMEOUT_MS * 2)
    expect(ports).toHaveLength(1)
    expect(onEnded).not.toHaveBeenCalled()
  })

  it("finds the frame that replaces one that is gone", async () => {
    await startIn(3)
    frames = { 0: null }
    latest().drop()
    await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
    frames = { 0: null, 7: { readiness: "paused", area: 9 } }
    await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
    expect(latest().frameId).toBe(7)
  })

  it("ends when no player comes back", async () => {
    await startIn(3)
    frames = { 0: null }
    latest().drop()
    await vi.advanceTimersByTimeAsync(LOST_FRAME_TIMEOUT_MS + LOOK_AGAIN_MS)
    expect(onEnded.mock.calls).toEqual([["audio_ended"]])
  })
})
