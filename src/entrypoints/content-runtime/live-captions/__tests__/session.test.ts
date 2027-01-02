// @vitest-environment jsdom
import type { LiveCaptionsSession } from "../session"
import { act } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  playerShowsLiveCaptionAtom,
  subtitlesShowContentAtom,
  subtitlesShowStateAtom,
  subtitlesStateAtom,
  subtitlesStore,
} from "@/entrypoints/subtitles.content/atoms"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { LIVE_CAPTION_LAYER_ID, READ_FROG_SUBTITLES_UI_HOST_ID } from "@/utils/constants/subtitles"
import { liveCaptionAtom } from "../atoms"
import { createLiveCaptionsSession, NOTICE_HOLD_MS } from "../session"

const translator = vi.hoisted(() => ({
  translate: vi.fn<(text: string, source: { language: string }) => Promise<string>>(),
}))

vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: vi.fn<() => Promise<unknown>>().mockResolvedValue(null),
}))
vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  setUiLanguage: vi.fn<() => Promise<void>>(),
}))
vi.mock("@/utils/live-captions/translate-caption", () => ({
  translateCaption: translator.translate,
}))

function addPlayerLayer(rect: { width: number; height: number }) {
  const player = document.createElement("div")
  const layer = document.createElement("div")
  layer.id = READ_FROG_SUBTITLES_UI_HOST_ID
  layer.getBoundingClientRect = () => rect as DOMRect
  player.append(layer)
  document.body.append(player)
  return player
}

function setFullscreen(element: Element | null) {
  Object.defineProperty(document, "fullscreenElement", { configurable: true, value: element })
  act(() => void document.dispatchEvent(new Event("fullscreenchange")))
}

const pageBoxes = () =>
  document
    .getElementById(LIVE_CAPTION_LAYER_ID)
    ?.firstElementChild?.shadowRoot?.querySelectorAll(".rf-live-caption-box") ?? []
const caption = () => subtitlesStore.get(liveCaptionAtom)

describe("live captions session", () => {
  let session: LiveCaptionsSession
  const send = (event: Parameters<LiveCaptionsSession["handleEvent"]>[0]) =>
    act(() => session.handleEvent(event))

  beforeEach(async () => {
    vi.useFakeTimers()
    translator.translate.mockReset().mockResolvedValue("译文")
    // jsdom has neither.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    )
    window.matchMedia = () =>
      ({ matches: false, addEventListener() {}, removeEventListener() {} }) as never
    session = await createLiveCaptionsSession()
  })

  afterEach(() => {
    act(() => session.destroy())
    setFullscreen(null)
    document.body.replaceChildren()
    subtitlesStore.set(subtitlesStateAtom, null)
    subtitlesStore.set(configAtom, DEFAULT_CONFIG)
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("shows one box over a page without a player layer, and takes the layer away at the end", () => {
    send({ kind: "listening", resumed: false })
    expect(pageBoxes()).toHaveLength(1)
    expect(subtitlesStore.get(playerShowsLiveCaptionAtom)).toBe(false)

    send({ kind: "ended", reason: "stopped" })
    expect(caption()).toBeNull()
    expect(document.getElementById(LIVE_CAPTION_LAYER_ID)).toBeNull()
  })

  it("leaves the page layer out where the player has a layer to show it in", () => {
    addPlayerLayer({ width: 800, height: 450 })
    send({ kind: "listening", resumed: false })

    expect(caption()?.layer).toBe("player")
    expect(pageBoxes()).toHaveLength(0)
  })

  it("uses the page layer over a hidden player, and moves once the player shows", () => {
    const rect = { width: 0, height: 0 }
    addPlayerLayer(rect)
    send({ kind: "listening", resumed: false })
    expect(caption()?.layer).toBe("page")

    Object.assign(rect, { width: 800, height: 450 })
    send({ kind: "partial", text: "hello there" })
    expect(caption()?.layer).toBe("player")
    expect(pageBoxes()).toHaveLength(0)
  })

  it("follows fullscreen away from the player at once, and back", () => {
    addPlayerLayer({ width: 800, height: 450 })
    const other = document.createElement("div")
    document.body.append(other)
    send({ kind: "listening", resumed: false })

    setFullscreen(other)
    expect(caption()?.layer).toBe("page")
    setFullscreen(null)
    expect(caption()?.layer).toBe("player")
  })

  it("shows in the player over the error AI subtitles left there", () => {
    addPlayerLayer({ width: 800, height: 450 })
    subtitlesStore.set(subtitlesStateAtom, { state: "error", message: "live" })
    subtitlesStore.set(configAtom, {
      ...DEFAULT_CONFIG,
      liveCaptions: { ...DEFAULT_CONFIG.liveCaptions, displayMode: "translationOnly" },
    })
    send({ kind: "listening", resumed: false })

    expect(subtitlesStore.get(subtitlesShowContentAtom)).toBe(true)
    expect(subtitlesStore.get(subtitlesShowStateAtom)).toBeUndefined()

    send({ kind: "ended", reason: "stopped" })
    expect(subtitlesStore.get(subtitlesShowStateAtom)).toBe("error")
  })

  it("puts the page layer back when the page redraws itself without it", () => {
    send({ kind: "listening", resumed: false })
    document.body.replaceChildren()
    send({ kind: "partial", text: "hello there" })

    expect(pageBoxes()).toHaveLength(1)
  })

  it("drops a translation that comes back after its capture ended", async () => {
    let finish = (_translation: string) => {}
    translator.translate.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    send({ kind: "listening", resumed: false })
    send({ kind: "final", text: "The first capture says this." })
    await act(async () => {})
    expect(translator.translate).toHaveBeenCalled()

    send({ kind: "ended", reason: "stopped" })
    send({ kind: "listening", resumed: false })
    await act(async () => finish("上一场"))

    expect(caption()).toMatchObject({ lines: [], status: "listening" })
  })

  it("says so while translations keep failing, until one works again", async () => {
    translator.translate.mockRejectedValue(new Error("down"))
    send({ kind: "listening", resumed: false })
    send({ kind: "final", text: "The first sentence is over." })
    await act(async () => {})
    expect(caption()?.notice).toBeUndefined()

    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(caption()?.notice).toBe("subtitles.state.translationFailing")

    translator.translate.mockResolvedValue("译文")
    send({ kind: "final", text: "The second sentence is over." })
    await act(async () => {})
    expect(caption()?.notice).toBeUndefined()
    expect(caption()?.lines.at(-1)?.translation).toBe("译文")
  })

  it("translates from the language last heard, and from none before one is", async () => {
    send({ kind: "listening", resumed: false })
    send({ kind: "final", text: "The first sentence is over." })
    await act(async () => {})
    expect(translator.translate.mock.lastCall?.[1].language).toBeUndefined()

    send({ kind: "final", text: "今日は川に行きます。", language: "ja" })
    await act(async () => {})

    expect(translator.translate.mock.lastCall?.[1].language).toBe("ja")
  })

  it("does not bring a sentence back after it has gone from the screen", async () => {
    send({ kind: "listening", resumed: false })
    send({ kind: "final", text: "The first sentence is over." })
    await act(async () => {})
    act(() => void vi.advanceTimersByTime(6_000))

    send({ kind: "partial", text: "hello" })
    expect(caption()?.lines.map((line) => line.text)).toEqual(["hello"])
  })

  it("clears the caption once nothing has followed it for a while", () => {
    send({ kind: "partial", text: "hello there" })
    expect(caption()?.lines).toHaveLength(1)

    act(() => void vi.advanceTimersByTime(6_000))
    expect(caption()?.lines).toEqual([])
  })

  it("shows the server's translation word by word, and translates nothing itself", () => {
    const words = () => {
      const { original = [], translation = [] } = caption()?.words ?? {}
      const join = (row: typeof original) => row.map(({ text }) => text).join("")
      return [join(original), join(translation)]
    }
    send({ kind: "listening", resumed: false, translates: true })
    send({ kind: "partial", text: "hello there" })
    expect(words()).toEqual(["hello ", ""])
    send({ kind: "translation", text: "你好" })
    act(() => void vi.advanceTimersByTime(500))
    expect(words()).toEqual(["hello there", "你好"])
    const rows = pageBoxes()[0]!.querySelectorAll(".rf-live-caption-host")
    expect([...rows].map((row) => row.textContent)).toEqual(["hello there", "你好"])
    expect(translator.translate).not.toHaveBeenCalled()

    act(() => void vi.advanceTimersByTime(6_000))
    expect(words()).toEqual(["", ""])

    // The next run may reach a server that does not translate.
    send({ kind: "listening", resumed: false })
    send({ kind: "partial", text: "hello" })
    expect(caption()?.words).toBeUndefined()
    expect(caption()?.lines).toHaveLength(1)
  })

  it("goes by what the server can do after a reconnect", async () => {
    send({ kind: "listening", resumed: false, translates: true })
    send({ kind: "reconnecting" })
    send({ kind: "listening", resumed: true })
    send({ kind: "final", text: "The first sentence is over." })
    await act(async () => {})
    expect(caption()?.words).toBeUndefined()
    expect(caption()?.lines).toHaveLength(1)
    expect(translator.translate).toHaveBeenCalled()

    send({ kind: "reconnecting" })
    send({ kind: "listening", resumed: true, translates: true })
    send({ kind: "partial", text: "hello" })
    expect(caption()?.words?.original.map(({ text }) => text)).toEqual(["hello"])
  })

  it("says it connects and listens until the first words, and keeps the caption over a reconnect", () => {
    send({ kind: "connecting" })
    expect(caption()?.status).toBe("connecting")
    send({ kind: "listening", resumed: false })
    expect(caption()?.status).toBe("listening")
    send({ kind: "partial", text: "hello there" })
    expect(caption()?.status).toBeUndefined()

    send({ kind: "reconnecting" })
    expect(caption()).toMatchObject({ status: "reconnecting", lines: [{ text: "hello there" }] })
    send({ kind: "listening", resumed: true })
    expect(caption()?.status).toBeUndefined()
    expect(caption()?.lines).toHaveLength(1)
  })

  it("says why captions ended where they were, with what to do, until dismissed or a while later", async () => {
    send({ kind: "listening", resumed: false })
    send({ kind: "ended", reason: "connection_lost" })
    await act(async () => session.showNotice("connection_lost"))
    expect(caption()?.end).toMatchObject({
      message: "liveCaptions.notice.connection_lost",
      action: { kind: "restart" },
    })
    act(() => caption()?.end?.dismiss())
    expect(caption()).toBeNull()

    await act(async () => session.showNotice("idle"))
    act(() => void vi.advanceTimersByTime(NOTICE_HOLD_MS))
    expect(caption()).toBeNull()
    expect(document.getElementById(LIVE_CAPTION_LAYER_ID)).toBeNull()
  })

  it("keeps a refused start from covering captions that run", async () => {
    send({ kind: "partial", text: "hello there" })
    await act(async () => session.showNotice("failed"))
    expect(caption()?.end).toBeUndefined()
  })

  it("shows what the reader says beside the tab, under a speaker of its own", () => {
    send({ kind: "listening", resumed: false, translates: true })
    send({ kind: "microphone", state: "on" })
    expect(caption()?.microphone).toBe("on")
    send({ kind: "final", text: "Shall we", turns: [{ speaker: "1", text: "Shall we" }] })
    send({ kind: "final", text: "Yes", source: "microphone" })
    send({ kind: "translation", text: "好", source: "microphone" })
    act(() => void vi.advanceTimersByTime(500))
    expect(caption()?.words?.original.map(({ speaker }) => speaker)).toEqual(["1", "1", "me"])
    expect(caption()?.words?.translation).toMatchObject([{ text: "好", speaker: "me" }])

    send({ kind: "listening", resumed: false })
    expect(caption()?.microphone).toBeUndefined()
  })
})
