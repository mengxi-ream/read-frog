// @vitest-environment jsdom
import type { ReactNode } from "react"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { SubtitlesUIContext } from "../../ui/subtitles-ui-context"
import { useRoomBelowPlayer } from "../use-room-below-player"

const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 780, scale: 1 })
let playerBottom = 280

function renderRoom({ onPhone = true } = {}) {
  const phonePlayer = onPhone ? { minFontSize: 14 } : undefined
  const player = document.createElement("div")
  player.getBoundingClientRect = () => ({ bottom: playerBottom }) as DOMRect
  const host = document.createElement("div")
  player.append(host)
  document.body.append(player)
  const root = document.createElement("div")
  host.attachShadow({ mode: "open" }).append(root)

  const wrapper = ({ children }: { children: ReactNode }) => (
    <ShadowWrapperContext value={root}>
      <SubtitlesUIContext value={{ phonePlayer } as never}>{children}</SubtitlesUIContext>
    </ShadowWrapperContext>
  )
  return renderHook(() => useRoomBelowPlayer(), { wrapper }).result
}

function change(target: EventTarget, type: string, apply: () => void) {
  act(() => {
    apply()
    target.dispatchEvent(new Event(type))
  })
}

describe("useRoomBelowPlayer", () => {
  beforeEach(() => {
    playerBottom = 280
    Object.assign(viewport, { offsetTop: 0, height: 780, scale: 1 })
    vi.stubGlobal("visualViewport", viewport)
    vi.stubGlobal("innerHeight", 780)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ""
  })

  it("follows the page under the player and the keyboard over it", () => {
    const room = renderRoom()
    expect(room.current).toBe(500)

    change(window, "scroll", () => (playerBottom = 232))
    expect(room.current).toBe(548)

    // Too little is left over a keyboard: the window is worth more than the picture.
    change(viewport, "resize", () => (viewport.height = 480))
    expect(room.current).toBeUndefined()

    change(viewport, "resize", () => (viewport.height = 780))
    expect(room.current).toBe(548)
  })

  it("does not take a zoomed page for one with a keyboard", () => {
    Object.assign(viewport, { height: 390, scale: 2 })
    expect(renderRoom().current).toBe(500)
  })

  it("leaves the window its own height in fullscreen, on other players and with the player out of sight", () => {
    playerBottom = 780
    expect(renderRoom().current).toBeUndefined()

    // Scrolled away, on a phone on its side: the page doesn't keep the player in sight there.
    playerBottom = -139
    expect(renderRoom().current).toBeUndefined()

    playerBottom = 280
    expect(renderRoom({ onPhone: false }).current).toBeUndefined()
  })
})
