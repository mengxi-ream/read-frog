// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY } from "@/utils/side-panel"
import { bindSidePanelSelectionForwarding } from "../bind-side-panel-selection"

const { sendMessageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data: unknown) => Promise<void>>(),
}))

vi.mock("@/utils/message", () => ({
  sendMessage: sendMessageMock,
}))

const FOLLOW_KEY = `local:${SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY}` as const

function select(text: string) {
  document.body.innerHTML = `<p id="text">${text}</p>`
  document.getSelection()?.selectAllChildren(document.getElementById("text")!)
}

function release(type: "mouseup" | "keyup" = "mouseup") {
  document.dispatchEvent(new Event(type))
}

describe("bindSidePanelSelectionForwarding", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    sendMessageMock.mockReset().mockResolvedValue(undefined)
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0)
      return 0
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.getSelection()?.removeAllRanges()
  })

  it("sends a new selection to the side panel while the panel follows the page", async () => {
    await storage.setItem(FOLLOW_KEY, true)
    const cleanup = await bindSidePanelSelectionForwarding()

    select("Hello world")
    release()

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "Hello world",
    })
    cleanup()
  })

  it("also sends a selection made with the keyboard", async () => {
    await storage.setItem(FOLLOW_KEY, true)
    const cleanup = await bindSidePanelSelectionForwarding()

    select("Shift and arrows")
    release("keyup")

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "Shift and arrows",
    })
    cleanup()
  })

  it("sends nothing while the switch is off", async () => {
    const cleanup = await bindSidePanelSelectionForwarding()

    select("Hello world")
    release()

    expect(sendMessageMock).not.toHaveBeenCalled()
    cleanup()
  })

  it("starts when the switch turns on, and stops when the page is cleaned up", async () => {
    const cleanup = await bindSidePanelSelectionForwarding()
    await storage.setItem(FOLLOW_KEY, true)
    await vi.waitFor(() => {
      select("After switching on")
      release()
      expect(sendMessageMock).toHaveBeenCalledWith("sidePanelSelectionChanged", {
        text: "After switching on",
      })
    })

    cleanup()
    sendMessageMock.mockClear()
    select("After cleanup")
    release()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("sends a selection once, not again on every release", async () => {
    await storage.setItem(FOLLOW_KEY, true)
    const cleanup = await bindSidePanelSelectionForwarding()

    select("Same text")
    release()
    release("keyup")

    expect(sendMessageMock).toHaveBeenCalledOnce()
    cleanup()
  })

  it("ignores a release with nothing selected", async () => {
    await storage.setItem(FOLLOW_KEY, true)
    const cleanup = await bindSidePanelSelectionForwarding()

    document.body.innerHTML = "<p>Nothing selected</p>"
    release()

    expect(sendMessageMock).not.toHaveBeenCalled()
    cleanup()
  })

  it("drops the send quietly when no panel is open to answer", async () => {
    sendMessageMock.mockRejectedValue(new Error("Could not establish connection."))
    await storage.setItem(FOLLOW_KEY, true)
    const cleanup = await bindSidePanelSelectionForwarding()

    select("Nobody is listening")
    release()
    await Promise.resolve()

    expect(sendMessageMock).toHaveBeenCalledOnce()
    cleanup()
  })
})
