// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isolatePlayerEvents } from "../isolate-player-events"

describe("isolatePlayerEvents", () => {
  const onPlayerClick = vi.fn<() => void>()
  let player: HTMLElement
  let host: HTMLElement

  beforeEach(() => {
    vi.useFakeTimers()
    onPlayerClick.mockClear()
    player = document.createElement("div")
    host = document.createElement("div")
    player.append(host)
    document.body.append(player)
    player.addEventListener("click", onPlayerClick)
    isolatePlayerEvents(host)
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  const send = (target: Element, type: string) =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }))

  it("keeps the click of a press on the host that is let go outside it from the player", () => {
    send(host, "pointerdown")
    send(player, "pointerup")
    send(player, "click")
    expect(onPlayerClick).not.toHaveBeenCalled()

    vi.runAllTimers()
    send(player, "click")
    expect(onPlayerClick).toHaveBeenCalledOnce()
  })

  // The browser takes the finger for the scroll: no click of this press will come.
  it("leaves the player the tap that follows a page scroll begun on the host", () => {
    send(host, "pointerdown")
    send(host, "pointercancel")

    send(player, "pointerdown")
    send(player, "pointerup")
    send(player, "click")
    expect(onPlayerClick).toHaveBeenCalledOnce()
  })
})
