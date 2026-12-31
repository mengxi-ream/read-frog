// @vitest-environment jsdom
import type { SubtitlesProvidersAdapter } from "../../../adapter/subtitles-providers-adapter"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TRANSLATE_BUTTON_CONTAINER_ID } from "@/utils/constants/subtitles"
import { keepPhoneTranslateButton } from "../phone-translate-button"

vi.mock("../../../renderer/render-translate-button", async () => {
  const { TRANSLATE_BUTTON_CONTAINER_ID: id } = await import("@/utils/constants/subtitles")
  return {
    renderSubtitlesTranslateButton: () => {
      const button = document.createElement("div")
      button.id = id
      return button
    },
  }
})

const adapter = {} as SubtitlesProvidersAdapter

function drawRow(): HTMLElement {
  document.querySelector(".player-controls-top")?.remove()
  const row = document.createElement("div")
  row.className = "player-controls-top"
  row.append(document.createElement("button"))
  document.body.append(row)
  return row
}

const buttons = () => document.querySelectorAll(`#${TRANSLATE_BUTTON_CONTAINER_ID}`)
const nextFrames = () => new Promise((resolve) => setTimeout(resolve, 50))

describe("keepPhoneTranslateButton", () => {
  let stop = () => {}

  beforeEach(() => {
    document.body.innerHTML = ""
  })

  afterEach(() => stop())

  it("waits for the row, and moves the same button into each new one", async () => {
    stop = keepPhoneTranslateButton(adapter)
    expect(buttons()).toHaveLength(0)

    const firstRow = drawRow()
    await vi.waitFor(() => expect(buttons()).toHaveLength(1))
    const button = buttons()[0]
    expect(firstRow.firstElementChild).toBe(button)

    const nextRow = drawRow()
    await vi.waitFor(() => expect(nextRow.firstElementChild).toBe(button))
    expect(buttons()).toHaveLength(1)
  })

  it("stays with the player's buttons when a label comes in beside them", async () => {
    const row = drawRow()
    stop = keepPhoneTranslateButton(adapter)
    const button = buttons()[0]

    const group = document.createElement("div")
    group.className = "player-controls-top-right"
    group.append(...row.querySelectorAll("button"))
    row.append(document.createElement("div"), group)
    await vi.waitFor(() => expect(group.firstElementChild).toBe(button))

    const nextRow = drawRow()
    await vi.waitFor(() => expect(nextRow.firstElementChild).toBe(button))
  })

  it("does not come back with a row drawn just before it stopped", async () => {
    drawRow()
    stop = keepPhoneTranslateButton(adapter)
    expect(buttons()).toHaveLength(1)

    drawRow()
    // The change is seen by now, and waits for its frame.
    await Promise.resolve()
    stop()
    await nextFrames()

    expect(buttons()).toHaveLength(0)
  })

  it("replaces a button left by a dead instance of the script", () => {
    const row = drawRow()
    const stale = document.createElement("div")
    stale.id = TRANSLATE_BUTTON_CONTAINER_ID
    row.prepend(stale)

    stop = keepPhoneTranslateButton(adapter)

    expect(stale.isConnected).toBe(false)
    expect(buttons()).toHaveLength(1)
  })

  it("keeps a finger on it from the player, which speeds up while one is held", () => {
    const row = drawRow()
    const onTouch = vi.fn<() => void>()
    row.addEventListener("touchstart", onTouch)
    stop = keepPhoneTranslateButton(adapter)

    buttons()[0]!.dispatchEvent(new Event("touchstart", { bubbles: true, composed: true }))

    expect(onTouch).not.toHaveBeenCalled()
  })
})
