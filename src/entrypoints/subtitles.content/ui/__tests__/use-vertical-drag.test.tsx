// @vitest-environment jsdom
import type { SubtitlePosition } from "../../atoms"
import { act, render } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { subtitlesPositionAtom } from "../../atoms"
import { subtitlesPointerAtom } from "../../learning/atoms"
import { SubtitlesUIContext } from "../subtitles-ui-context"
import { useVerticalDrag } from "../use-vertical-drag"

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  // Imported here: the test reads this module's atom, so the factory runs before the
  // file's own imports are ready.
  const { DEFAULT_CONFIG } = await import("@/utils/constants/config")
  type VideoSubtitlesConfig = typeof DEFAULT_CONFIG.videoSubtitles
  const stored = atom<VideoSubtitlesConfig>(DEFAULT_CONFIG.videoSubtitles)
  // Like the real atom, a write merges into the config it holds.
  const videoSubtitles = atom(
    (get) => get(stored),
    (get, set, patch: Partial<VideoSubtitlesConfig>) => set(stored, { ...get(stored), ...patch }),
  )
  return { configFieldsAtomMap: { videoSubtitles } }
})

const controls = vi.hoisted(() => ({
  initiallyVisible: true,
  setVisible: (_visible: boolean) => {},
}))

// Controls 50px tall that start out shown, in a 500px player: 10% of its height. The lowest
// a box that keeps still goes, 8px, is 1.6%.
vi.mock("../use-controls-visible", async () => {
  const { useState } = await import("react")
  const measuredInfo = (controlsVisible: boolean) => ({ controlsVisible, controlsHeight: 50 })
  return {
    useControlsInfo: () => {
      const [info, setInfo] = useState(() => measuredInfo(controls.initiallyVisible))
      // oxlint-disable-next-line react/globals -- test double hands its setter to the test
      controls.setVisible = (visible) => setInfo(measuredInfo(visible))
      return info
    },
  }
})

function SubtitlesBox() {
  const { refs, windowStyle, positionStyle } = useVerticalDrag()
  return (
    // oxlint-disable-next-line react/refs -- the ref object is handed to the ref prop; nothing reads .current here
    <div ref={refs.window} style={{ fontSize: windowStyle.fontSize }}>
      {/* oxlint-disable-next-line react/refs -- the ref object is handed to the ref prop; nothing reads .current here */}
      <div ref={refs.container} data-testid="box" style={positionStyle}>
        {/* oxlint-disable-next-line react/refs -- the ref object is handed to the ref prop; nothing reads .current here */}
        <div ref={refs.handle} />
      </div>
    </div>
  )
}

/** A store with the subtitles saved at `position`, kept still when the controls appear or not. */
function createBoxStore({
  keepStill = false,
  position = { anchor: "bottom", percent: 10 },
}: { keepStill?: boolean; position?: SubtitlePosition } = {}) {
  const store = createStore()
  store.set(subtitlesPositionAtom, position)
  setKeepStill(store, keepStill)
  return store
}

function setKeepStill(store: ReturnType<typeof createStore>, keepStillWhenControlsAppear: boolean) {
  const { style } = store.get(configFieldsAtomMap.videoSubtitles)
  void store.set(configFieldsAtomMap.videoSubtitles, {
    style: { ...style, keepStillWhenControlsAppear },
  })
}

function savedPosition(store: ReturnType<typeof createStore>) {
  return store.get(configFieldsAtomMap.videoSubtitles).position
}

/** Mounts the box the way the subtitles do: in a shadow root whose host sits in the player. */
function renderBox(
  store: ReturnType<typeof createStore>,
  ui: Partial<React.ContextType<typeof SubtitlesUIContext>> = {},
) {
  const player = document.createElement("div")
  player.getBoundingClientRect = () =>
    ({ top: 0, left: 0, right: 800, bottom: 500, width: 800, height: 500 }) as DOMRect
  const host = document.createElement("div")
  player.append(host)
  document.body.append(player)
  const mount = document.createElement("div")
  host.attachShadow({ mode: "open" }).append(mount)

  render(
    <Provider store={store}>
      <SubtitlesUIContext value={ui as React.ContextType<typeof SubtitlesUIContext>}>
        <SubtitlesBox />
      </SubtitlesUIContext>
    </Provider>,
    { container: mount },
  )
  return mount.querySelector<HTMLElement>('[data-testid="box"]')!
}

/** The box's drag handle, with the box low in the player so a drag stays in the lower half. */
function lowBoxHandle(box: HTMLElement) {
  box.getBoundingClientRect = () =>
    ({ top: 400, bottom: 440, height: 40, left: 0, right: 800, width: 800 }) as DOMRect
  const handle = box.firstElementChild as HTMLElement
  handle.setPointerCapture = () => {}
  return handle
}

function pointer(element: HTMLElement, type: string, clientY: number) {
  act(() => {
    element.dispatchEvent(new MouseEvent(type, { button: 0, clientY, bubbles: true }))
  })
}

describe("useVerticalDrag", () => {
  beforeEach(() => {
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
    document.body.replaceChildren()
    controls.initiallyVisible = true
  })

  describe("moving with the controls (the switch off)", () => {
    it("stays where it was shown while held, even when the controls appear as the pointer arrives", () => {
      const store = createBoxStore()
      const box = renderBox(store)
      act(() => controls.setVisible(false))

      act(() => {
        store.set(subtitlesPointerAtom, "mouse")
        controls.setVisible(true)
      })
      expect(box.style.bottom).toBe("10%")

      act(() => store.set(subtitlesPointerAtom, null))
      expect(box.style.bottom).toBe("20%")
    })

    it("can't be dragged onto the controls while they show", () => {
      const store = createBoxStore()
      const box = renderBox(store)
      const handle = lowBoxHandle(box)

      pointer(handle, "pointerdown", 300)
      pointer(handle, "pointermove", 400)
      pointer(handle, "pointerup", 400)

      expect(box.style.bottom).toBe("10%")
      expect(savedPosition(store)).toEqual({ anchor: "bottom", percent: 0 })
    })
  })

  describe("keeping still when the controls appear (the switch on)", () => {
    it("sits 8px above the player's bottom edge when saved lower, controls shown or not", () => {
      const store = createBoxStore({ keepStill: true, position: { anchor: "bottom", percent: 0 } })
      const box = renderBox(store)
      expect(box.style.bottom).toBe("1.6%")

      act(() => controls.setVisible(false))
      expect(box.style.bottom).toBe("1.6%")
      expect(store.get(subtitlesPositionAtom)).toEqual({ anchor: "bottom", percent: 0 })
    })

    it("drags down over the controls to 8px above the player's bottom edge, and saves that", () => {
      const store = createBoxStore({ keepStill: true })
      const box = renderBox(store)
      const handle = lowBoxHandle(box)

      // Down 100px (20%), past the bottom: it stops at 8px, over the controls.
      pointer(handle, "pointerdown", 300)
      pointer(handle, "pointermove", 400)
      expect(box.style.bottom).toBe("1.6%")
      pointer(handle, "pointerup", 400)

      expect(savedPosition(store)).toEqual({ anchor: "bottom", percent: 1.6 })
      act(() => controls.setVisible(false))
      expect(box.style.bottom).toBe("1.6%")
    })

    it("drags from where the box is seen when it was saved lower", () => {
      const store = createBoxStore({ keepStill: true, position: { anchor: "bottom", percent: 0 } })
      const box = renderBox(store)
      const handle = lowBoxHandle(box)

      // Up 100px (20%) from 1.6%, not from the 0% saved.
      pointer(handle, "pointerdown", 300)
      pointer(handle, "pointermove", 200)
      pointer(handle, "pointerup", 200)

      expect(box.style.bottom).toBe("21.6%")
      expect(savedPosition(store)).toEqual({ anchor: "bottom", percent: 21.6 })
    })

    it("keeps the position saved lower through a push down or a twitch of the handle", () => {
      const store = createBoxStore({ keepStill: true, position: { anchor: "bottom", percent: 0 } })
      const box = renderBox(store)
      const handle = lowBoxHandle(box)

      pointer(handle, "pointerdown", 300)
      pointer(handle, "pointermove", 400)
      pointer(handle, "pointerup", 400)
      pointer(handle, "pointerdown", 300)
      pointer(handle, "pointermove", 300)
      pointer(handle, "pointerup", 300)

      expect(box.style.bottom).toBe("1.6%")
      expect(store.get(subtitlesPositionAtom)).toEqual({ anchor: "bottom", percent: 0 })
      expect(savedPosition(store)).toEqual({ anchor: "bottom", percent: 0 })
    })

    it("goes back to making room for the controls from the same saved position when turned off", () => {
      const store = createBoxStore({ keepStill: true, position: { anchor: "bottom", percent: 0 } })
      const box = renderBox(store)
      expect(box.style.bottom).toBe("1.6%")

      act(() => setKeepStill(store, false))
      expect(box.style.bottom).toBe("10%")
      act(() => controls.setVisible(false))
      expect(box.style.bottom).toBe("0%")
      expect(store.get(subtitlesPositionAtom)).toEqual({ anchor: "bottom", percent: 0 })
    })
  })

  describe("in a phone's low player", () => {
    const phone = (minFontSize = 14) => ({
      phonePlayer: { controlsLayer: "#controls", minFontSize },
    })

    it("rises only as far as the controls reach", () => {
      const low = renderBox(createBoxStore({ position: { anchor: "bottom", percent: 4 } }), phone())
      expect(low.style.bottom).toBe("10%")

      const clear = renderBox(
        createBoxStore({ position: { anchor: "bottom", percent: 30 } }),
        phone(),
      )
      expect(clear.style.bottom).toBe("30%")
    })

    it("drags from where the controls have it, and keeps the saved place if it is not moved", () => {
      const store = createBoxStore({ position: { anchor: "bottom", percent: 4 } })
      const box = renderBox(store, phone())
      const handle = lowBoxHandle(box)

      pointer(handle, "pointerdown", 300)
      pointer(handle, "pointermove", 350)
      pointer(handle, "pointerup", 350)
      expect(box.style.bottom).toBe("10%")
      expect(savedPosition(store)).toEqual({ anchor: "bottom", percent: 4 })

      // Up 50px (10%) from the controls' 10%, not from the 4% saved.
      pointer(handle, "pointerdown", 300)
      pointer(handle, "pointermove", 250)
      pointer(handle, "pointerup", 250)
      expect(box.style.bottom).toBe("20%")
      expect(savedPosition(store)).toEqual({ anchor: "bottom", percent: 20 })
    })

    it("stays under the finger as it crosses the middle with the controls up", () => {
      const store = createBoxStore({ position: { anchor: "top", percent: 40 } })
      const box = renderBox(store, phone())
      const handle = lowBoxHandle(box)

      // The box's bottom edge is at 440px of 500.
      pointer(handle, "pointerdown", 300)
      pointer(handle, "pointermove", 300)
      expect(box.style.bottom).toBe("12%")
      pointer(handle, "pointermove", 250)
      expect(box.style.bottom).toBe("22%")
    })

    // 3% of the test player's 500px is 15px.
    it.each([
      [14, "15px"],
      [18, "18px"],
    ])("keeps the text at %ipx or more", (minFontSize, fontSize) => {
      const box = renderBox(createBoxStore(), phone(minFontSize))
      expect(box.parentElement!.style.fontSize).toBe(fontSize)
    })
  })
})
