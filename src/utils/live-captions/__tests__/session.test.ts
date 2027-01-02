import type { AudioSource, AudioSourceSink } from "../audio-source"
import type { LiveCaptionsEvent, ServerMessage } from "../protocol"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AudioSourceError } from "../audio-source"
import { LIVE_AUDIO, STOP_FRAME } from "../protocol"
import {
  createLiveCaptionsSession,
  FIRST_SOUND_WAIT_MS,
  MAX_HELD_CHUNKS,
  MAX_UNSENT_BYTES,
  RECONNECT_DELAYS_MS,
  RESUME_UNSENT_BYTES,
  STABLE_CONNECTION_MS,
  STOP_TIMEOUT_MS,
} from "../session"

class FakeSocket extends EventTarget {
  bufferedAmount = 0
  sent: unknown[] = []
  closed = false
  send(data: unknown) {
    this.sent.push(data)
  }
  close() {
    this.closed = true
  }
  say(message: ServerMessage) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }))
  }
  ready(remainingSec = 600) {
    this.say({ type: "ready", remainingSec })
  }
  drop() {
    this.dispatchEvent(new Event("close"))
  }
  audio() {
    return this.sent.filter((data) => data instanceof ArrayBuffer)
  }
}

const SAMPLES = (LIVE_AUDIO.sampleRate * LIVE_AUDIO.chunkMs) / 1000
const sound = () => new Int16Array(SAMPLES).fill(8_000).buffer
const silence = () => new Int16Array(SAMPLES).buffer

function setup(
  startSource: (sink: AudioSourceSink) => Promise<void> = async () => {},
  microphone = false,
) {
  const sockets: FakeSocket[] = []
  const events: LiveCaptionsEvent[] = []
  const stopSource = vi.fn<() => void>()
  let sink!: AudioSourceSink
  const source: AudioSource = {
    start: (given) => {
      sink = given
      return startSource(given)
    },
    stop: stopSource,
  }
  const session = createLiveCaptionsSession({
    source,
    microphone,
    connect: () => {
      const socket = new FakeSocket()
      sockets.push(socket)
      return socket as unknown as WebSocket
    },
    onEvent: (event) => events.push(event),
  })
  return {
    session,
    sockets,
    events,
    stopSource,
    hear: (chunk: ArrayBuffer, said?: ArrayBuffer) => sink.onChunk(chunk, said),
    hasMicrophone: (isHeard: boolean) => sink.onMicrophone(isHeard),
    endAudio: () => sink.onEnded("audio_ended"),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("createLiveCaptionsSession", () => {
  it("holds audio until the server is ready, then sends it in order", async () => {
    const { session, sockets, events, hear } = setup()
    await session.start()
    const chunks = [sound(), sound()]
    for (const chunk of chunks) hear(chunk)
    expect(sockets[0]!.sent).toEqual([])
    expect(session.state().phase).toBe("connecting")

    sockets[0]!.ready()
    expect(sockets[0]!.sent[0]).toBe(chunks[0])
    expect(sockets[0]!.sent[1]).toBe(chunks[1])
    expect(events).toEqual([{ kind: "connecting" }, { kind: "listening", resumed: false }])
    expect(session.state()).toMatchObject({ phase: "listening", remainingSec: 600 })
  })

  it("sends nothing while the tab is silent, and goes on when it is not", async () => {
    const { session, sockets, hear } = setup()
    await session.start()
    sockets[0]!.ready()
    hear(sound())
    for (let i = 0; i < 50; i++) hear(silence())
    const sent = sockets[0]!.sent.length
    for (let i = 0; i < 50; i++) hear(silence())
    expect(sockets[0]!.sent).toHaveLength(sent)
    expect(session.state().silent).toBe(true)

    hear(sound())
    expect(sockets[0]!.sent).toHaveLength(sent + 1)
    expect(session.state().silent).toBe(false)
  })

  it("does not call a tab silent before its first sound had time to arrive", async () => {
    const { session, sockets, hear } = setup()
    await session.start()
    sockets[0]!.ready()
    hear(silence())
    vi.advanceTimersByTime(FIRST_SOUND_WAIT_MS - 1)
    expect(session.state().silent).toBe(false)
    vi.advanceTimersByTime(1)
    expect(session.state().silent).toBe(true)
  })

  it("lets the last sentence finish on a stop", async () => {
    const { session, sockets, events, stopSource, hear } = setup()
    await session.start()
    sockets[0]!.ready()
    session.stop("stopped")
    expect(stopSource).toHaveBeenCalled()
    expect(sockets[0]!.sent.at(-1)).toBe(STOP_FRAME)
    hear(sound())
    expect(sockets[0]!.audio()).toEqual([])

    sockets[0]!.say({ type: "final", text: "Bye.", offsetMs: 0, durationMs: 100 })
    sockets[0]!.say({ type: "ended", reason: "stopped", remainingSec: 590 })
    expect(events.slice(2)).toEqual([
      { kind: "final", text: "Bye." },
      { kind: "ended", reason: "stopped" },
    ])
    expect(sockets[0]!.closed).toBe(true)
  })

  it("ends a stop the server never answers", async () => {
    const { session, sockets, events } = setup()
    await session.start()
    sockets[0]!.ready()
    session.stop("stopped")
    vi.advanceTimersByTime(STOP_TIMEOUT_MS)
    expect(events.at(-1)).toEqual({ kind: "ended", reason: "stopped" })
  })

  it("ends at once when the page is gone", async () => {
    const { session, sockets, events, stopSource } = setup()
    await session.start()
    sockets[0]!.ready()
    session.stop("navigated")
    expect(events.at(-1)).toEqual({ kind: "ended", reason: "navigated" })
    expect(sockets[0]!.closed).toBe(true)
    expect(stopSource).toHaveBeenCalled()
  })

  it("can be stopped while its audio is still being opened", async () => {
    let fail!: (error: Error) => void
    const opening = new Promise<void>((_, reject) => {
      fail = reject
    })
    const { session, sockets, events, stopSource } = setup(() => opening)
    const started = session.start()
    session.stop("stopped")
    // What a source torn down half way does.
    fail(new Error("the audio context is closed"))
    await expect(started).resolves.toBeUndefined()
    expect(events).toEqual([{ kind: "ended", reason: "stopped" }])
    expect(stopSource).toHaveBeenCalled()
    expect(sockets[0]!.closed).toBe(true)
  })

  it("releases everything when the audio can't be read", async () => {
    const { session, sockets, events, stopSource } = setup(async () => {
      throw new AudioSourceError("protected")
    })
    await expect(session.start()).rejects.toThrow("protected")
    expect(stopSource).toHaveBeenCalled()
    expect(sockets[0]!.closed).toBe(true)
    sockets[0]!.drop()
    vi.runAllTimers()
    expect(sockets).toHaveLength(1)
    expect(events).toEqual([])
  })

  it("hears a refusal that comes before the audio is open", async () => {
    let open!: () => void
    const { session, sockets, events } = setup(
      () =>
        new Promise((resolve) => {
          open = resolve
        }),
    )
    const started = session.start()
    sockets[0]!.say({ type: "ended", reason: "membership_required", remainingSec: null })
    open()
    await started
    expect(events).toEqual([{ kind: "ended", reason: "membership_required" }])
  })

  it.each(["quota_exhausted", "idle", "recognition_failed"] as const)(
    "passes on why the server ended it: %s",
    async (reason) => {
      const { session, sockets, events, stopSource } = setup()
      await session.start()
      sockets[0]!.ready()
      sockets[0]!.say({ type: "ended", reason, remainingSec: 0 })
      expect(events.at(-1)).toEqual({ kind: "ended", reason })
      expect(session.state().remainingSec).toBe(0)
      expect(stopSource).toHaveBeenCalled()
    },
  )

  it("ends when the audio is gone", async () => {
    const { session, events, endAudio } = setup()
    await session.start()
    endAudio()
    expect(events.at(-1)).toEqual({ kind: "ended", reason: "audio_ended" })
  })

  it.each(["a lost connection", "a server restart"])(
    "keeps the words and the audio across %s",
    async (cause) => {
      const { session, sockets, events, hear } = setup()
      await session.start()
      sockets[0]!.ready()
      sockets[0]!.say({ type: "partial", text: "we are", offsetMs: 0, durationMs: 100 })
      if (cause === "a server restart")
        sockets[0]!.say({ type: "ended", reason: "server_shutdown", remainingSec: 500 })
      else sockets[0]!.drop()
      expect(events.slice(-2)).toEqual([
        { kind: "final", text: "we are" },
        { kind: "reconnecting" },
      ])
      expect(session.state().phase).toBe("reconnecting")

      const missed = sound()
      hear(missed)
      vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0])
      sockets[1]!.ready()
      expect(sockets[1]!.sent[0]).toBe(missed)
      expect(session.state().phase).toBe("listening")
      expect(events.at(-1)).toEqual({ kind: "listening", resumed: true })
      expect(events.some(({ kind }) => kind === "ended")).toBe(false)
    },
  )

  it("holds only the newest audio while there is no connection", async () => {
    const { session, sockets, hear } = setup()
    await session.start()
    for (let i = 0; i < MAX_HELD_CHUNKS + 50; i++) hear(sound())
    const newest = sound()
    hear(newest)
    sockets[0]!.ready()
    expect(sockets[0]!.sent).toHaveLength(MAX_HELD_CHUNKS)
    expect(sockets[0]!.sent.at(-1)).toBe(newest)
  })

  it("gives up after its last try", async () => {
    const { session, sockets, events } = setup()
    await session.start()
    sockets[0]!.ready()
    sockets[0]!.drop()
    for (const delay of RECONNECT_DELAYS_MS) {
      vi.advanceTimersByTime(delay)
      sockets.at(-1)!.drop()
    }
    expect(events.at(-1)).toEqual({ kind: "ended", reason: "connection_lost" })
    expect(sockets).toHaveLength(RECONNECT_DELAYS_MS.length + 1)
  })

  it("gives up on a server that drops every connection as soon as it is ready", async () => {
    const { session, sockets, events } = setup()
    await session.start()
    for (const delay of RECONNECT_DELAYS_MS) {
      sockets.at(-1)!.ready()
      sockets.at(-1)!.drop()
      vi.advanceTimersByTime(delay)
    }
    sockets.at(-1)!.ready()
    sockets.at(-1)!.drop()
    vi.runAllTimers()
    expect(events.at(-1)).toEqual({ kind: "ended", reason: "connection_lost" })
    expect(sockets).toHaveLength(RECONNECT_DELAYS_MS.length + 1)
  })

  it.each(["words", "time"])(
    "starts its tries over after a connection that gave %s",
    async (sign) => {
      const { session, sockets, events } = setup()
      await session.start()
      for (let i = 0; i < RECONNECT_DELAYS_MS.length * 2; i++) {
        sockets.at(-1)!.ready()
        if (sign === "words")
          sockets.at(-1)!.say({ type: "final", text: "Hi.", offsetMs: 0, durationMs: 100 })
        else vi.advanceTimersByTime(STABLE_CONNECTION_MS)
        sockets.at(-1)!.drop()
        vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0])
      }
      expect(sockets).toHaveLength(RECONNECT_DELAYS_MS.length * 2 + 1)
      expect(events.some(({ kind }) => kind === "ended")).toBe(false)
    },
  )

  it("skips audio a slow network can't take until it has nearly caught up, and goes on", async () => {
    const { session, sockets, events, hear } = setup()
    await session.start()
    sockets[0]!.ready()
    const hearWith = (bufferedAmount: number) => {
      const before = sockets[0]!.sent.length
      sockets[0]!.bufferedAmount = bufferedAmount
      hear(sound())
      return sockets[0]!.sent.length > before
    }
    expect(hearWith(MAX_UNSENT_BYTES)).toBe(true)
    expect(hearWith(MAX_UNSENT_BYTES + 1)).toBe(false)
    expect(hearWith(RESUME_UNSENT_BYTES + 1)).toBe(false)
    expect(hearWith(RESUME_UNSENT_BYTES)).toBe(true)
    expect(hearWith(MAX_UNSENT_BYTES)).toBe(true)
    expect(session.state().phase).toBe("listening")
    expect(events.some(({ kind }) => kind === "ended")).toBe(false)
  })

  it("goes on with new audio right after what it held, also when it was skipping before", async () => {
    const { session, sockets, hear } = setup()
    await session.start()
    sockets[0]!.ready()
    sockets[0]!.bufferedAmount = MAX_UNSENT_BYTES + 1
    hear(sound())
    sockets[0]!.drop()
    for (let i = 0; i < MAX_HELD_CHUNKS + 50; i++) hear(sound())
    vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0])
    sockets[1]!.ready()
    sockets[1]!.bufferedAmount = MAX_HELD_CHUNKS * sound().byteLength
    hear(sound())
    expect(sockets[1]!.sent).toHaveLength(MAX_HELD_CHUNKS + 1)
  })

  it("says it reconnects once, then that the same run goes on, and passes on what language it hears", async () => {
    const { session, sockets, events } = setup()
    await session.start()
    expect(events).toEqual([{ kind: "connecting" }])
    sockets[0]!.ready()
    const span = { offsetMs: 0, durationMs: 100 }
    sockets[0]!.say({ type: "partial", text: "川", language: "ja", ...span })
    sockets[0]!.drop()
    vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0])
    sockets[1]!.drop()
    vi.advanceTimersByTime(RECONNECT_DELAYS_MS[1])
    sockets[2]!.ready()

    expect(events.slice(1)).toEqual([
      { kind: "listening", resumed: false },
      { kind: "partial", text: "川", language: "ja" },
      { kind: "final", text: "川", language: "ja" },
      { kind: "reconnecting" },
      { kind: "listening", resumed: true },
    ])
  })

  it("marks how long the latest start took, step by step", async () => {
    vi.useRealTimers()
    const marks = () =>
      performance
        .getEntriesByType("mark")
        .map(({ name }) => name)
        .filter((name) => name.startsWith("live-captions:"))
    const first = setup()
    await first.session.start()
    first.sockets[0]!.ready()
    first.hear(sound())
    first.sockets[0]!.say({ type: "partial", text: "hi", offsetMs: 0, durationMs: 100 })
    expect(marks().toSorted()).toEqual([
      "live-captions:audio-open",
      "live-captions:first-partial",
      "live-captions:first-sent",
      "live-captions:first-sound",
      "live-captions:ready",
      "live-captions:start",
    ])

    await setup().session.start()
    expect(marks().toSorted()).toEqual(["live-captions:audio-open", "live-captions:start"])
  })

  describe("with the reader's microphone", () => {
    const withMicrophone = async () => {
      const all = setup(undefined, true)
      await all.session.start()
      all.sockets[0]!.say({ type: "ready", remainingSec: 600, translates: true, microphone: true })
      const holds = () => all.sockets[0]!.audio().map((frame) => new Uint8Array(frame)[0])
      return { ...all, holds }
    }
    const states = (events: LiveCaptionsEvent[]) =>
      events.flatMap((event) => (event.kind === "microphone" ? [event.state] : []))

    it("says in each frame whose audio it has, and sends neither's silence", async () => {
      const { holds, hear, sockets } = await withMicrophone()
      hear(sound(), silence())
      hear(sound(), sound())
      for (let i = 0; i < 50; i++) hear(silence(), silence())
      const sent = holds().length
      hear(silence(), sound())
      expect(holds().slice(0, 2)).toEqual([1, 3])
      expect(holds().slice(sent)).toEqual([2])

      const both = sockets[0]!.audio()[1]!
      expect(both.byteLength).toBe(1 + 2 * sound().byteLength)
      expect(both.slice(1, 1 + sound().byteLength)).toEqual(sound())
    })

    it("sends nothing the reader says while muted", async () => {
      const { holds, hear, session, events } = await withMicrophone()
      session.muteMicrophone(true)
      hear(sound(), sound())
      hear(silence(), sound())
      session.muteMicrophone(false)
      hear(sound(), sound())
      expect(holds()).toEqual([1, 1, 3])
      expect(states(events)).toEqual(["on", "muted", "on"])
    })

    it("lets the recognizer hear the pause after a word cut off by muting", async () => {
      const { holds, hear, session, sockets } = await withMicrophone()
      hear(silence(), sound())
      session.muteMicrophone(true)
      for (let i = 0; i < 50; i++) hear(silence(), sound())
      expect(holds()).toEqual(Array.from({ length: 16 }, () => 2))
      const [, ...after] = sockets[0]!.audio()
      for (const frame of after) expect(frame.slice(1)).toEqual(silence())
      expect(session.state().silent).toBe(true)
    })

    it("goes on with the tab where there is no microphone, and says so", async () => {
      const { holds, hear, session, events, hasMicrophone } = await withMicrophone()
      hasMicrophone(false)
      hear(sound())
      expect(holds()).toEqual([1])
      expect(states(events)).toEqual(["on", "unavailable"])
      expect(session.state().microphone).toBe("unavailable")
    })

    it("sends the tab's audio as ever to a server that knows no microphone", async () => {
      const { session, sockets, hear } = setup(undefined, true)
      await session.start()
      const held = sound()
      hear(held, sound())
      sockets[0]!.say({ type: "ready", remainingSec: 600, translates: true })
      for (let i = 0; i < 50; i++) hear(silence(), sound())
      expect(sockets[0]!.audio()).toHaveLength(16)
      expect(sockets[0]!.audio()[0]).toBe(held)
      expect(session.state().microphone).toBe("unavailable")
    })

    it("sends the tab alone, in frames that say so, to a server that does not translate", async () => {
      const { session, sockets, hear } = setup(undefined, true)
      await session.start()
      hear(sound(), sound())
      hear(silence(), sound())
      sockets[0]!.say({ type: "ready", remainingSec: 600, microphone: true })
      hear(sound(), sound())
      const frames = sockets[0]!.audio()
      expect(frames.map((frame) => new Uint8Array(frame)[0])).toEqual([1, 1, 1])
      for (const frame of frames) expect(frame.byteLength).toBe(1 + sound().byteLength)
      expect(session.state().microphone).toBe("unavailable")
    })

    it("keeps what both were saying when the connection is lost", async () => {
      const { sockets, events } = await withMicrophone()
      const span = { offsetMs: 0, durationMs: 100 }
      sockets[0]!.say({ type: "partial", text: "So we", ...span })
      sockets[0]!.say({ type: "partial", text: "I think", source: "microphone", ...span })
      sockets[0]!.drop()
      expect(events.filter(({ kind }) => kind === "final")).toEqual([
        { kind: "final", text: "So we" },
        { kind: "final", text: "I think", source: "microphone" },
      ])
    })
  })
})
