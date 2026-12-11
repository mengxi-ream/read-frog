// @vitest-environment jsdom
import { act, render } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { currentVideoIdAtom, subtitlesPositionAtom } from "../../atoms"
import { subtitlesHoveredAtom } from "../../learning/atoms"
import { subtitlePositionSessionAtom } from "../../position-experiment/atoms"
import { SubtitlesUIContext } from "../subtitles-ui-context"
import { useVerticalDrag } from "../use-vertical-drag"

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  // Imported here: the test reads this module's atom, so the factory runs before the
  // file's own imports are ready.
  const { DEFAULT_CONFIG } = await import("@/utils/constants/config")
  return { configFieldsAtomMap: { videoSubtitles: atom(DEFAULT_CONFIG.videoSubtitles) } }
})

const controls = vi.hoisted(() => ({
  initiallyVisible: true,
  // Like the real hook: nothing measured on the first render, the controls right after.
  measureOnMount: false,
  setVisible: (_visible: boolean) => {},
}))
const countSubtitleUse = vi.hoisted(() => vi.fn<(use: string) => void>())

vi.mock("../../position-experiment/stats", () => ({ countSubtitleUse }))

// Controls 50px tall that start out shown, in a 500px player: 10% of its height.
vi.mock("../use-controls-visible", async () => {
  const { useEffect, useState } = await import("react")
  const measuredInfo = (controlsVisible: boolean) => ({ controlsVisible, controlsHeight: 50 })
  return {
    useControlsInfo: () => {
      const [info, setInfo] = useState(() =>
        controls.measureOnMount
          ? { controlsVisible: false, controlsHeight: 0 }
          : measuredInfo(controls.initiallyVisible),
      )
      useEffect(() => {
        if (controls.measureOnMount) setInfo(measuredInfo(controls.initiallyVisible))
      }, [])
      // oxlint-disable-next-line react/globals -- test double hands its setter to the test
      controls.setVisible = (visible) => setInfo(measuredInfo(visible))
      return info
    },
  }
})

function SubtitlesBox() {
  const { refs, positionStyle } = useVerticalDrag()
  return (
    // oxlint-disable-next-line react/refs -- the ref object is handed to the ref prop; nothing reads .current here
    <div ref={refs.window}>
      {/* oxlint-disable-next-line react/refs -- the ref object is handed to the ref prop; nothing reads .current here */}
      <div ref={refs.container} data-testid="box" style={positionStyle}>
        {/* oxlint-disable-next-line react/refs -- the ref object is handed to the ref prop; nothing reads .current here */}
        <div ref={refs.handle} />
      </div>
    </div>
  )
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
    controls.measureOnMount = false
    countSubtitleUse.mockReset()
  })

  it("stays where it was shown while held, even when the controls appear as the pointer arrives", () => {
    const store = createStore()
    const box = renderBox(store)
    act(() => controls.setVisible(false))

    act(() => {
      store.set(subtitlesHoveredAtom, true)
      controls.setVisible(true)
    })
    expect(box.style.bottom).toBe("10%")

    act(() => store.set(subtitlesHoveredAtom, false))
    expect(box.style.bottom).toBe("20%")
  })

  it("makes room for the controls as they show and hide, in the experiment's control arm too", () => {
    const store = storeInArm("control")
    const box = renderBox(store, { subtitlePositionExperiment: true })
    expect(box.style.bottom).toBe("20%")

    act(() => controls.setVisible(false))
    expect(box.style.bottom).toBe("10%")
    act(() => controls.setVisible(true))
    expect(box.style.bottom).toBe("20%")
    expect(uses("moves")).toBe(2)
    expect(uses("control_shows")).toBe(1)
  })
})

/** A store whose video is in `variant` of the subtitle-position experiment. */
function storeInArm(variant: "control" | "test", percent = 10) {
  const store = createStore()
  store.set(currentVideoIdAtom, "video-1")
  store.set(subtitlesPositionAtom, { anchor: "bottom", percent })
  store.set(subtitlePositionSessionAtom, {
    videoId: "video-1",
    settled: true,
    variant,
    exposed: true,
  })
  return store
}

function uses(use: string) {
  return countSubtitleUse.mock.calls.filter(([counted]) => counted === use).length
}

function pointer(element: HTMLElement, type: string, clientY: number) {
  act(() => {
    element.dispatchEvent(new MouseEvent(type, { button: 0, clientY, bubbles: true }))
  })
}

describe("useVerticalDrag in the subtitle-position experiment's test arm", () => {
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
    controls.measureOnMount = false
    countSubtitleUse.mockReset()
  })

  // The controls are 50px in a 500px player, so just above them is 58px: 11.6%.
  it("stays just above the controls whether they show or not", () => {
    const store = storeInArm("test")
    const box = renderBox(store, { subtitlePositionExperiment: true })
    expect(box.style.bottom).toBe("11.6%")

    act(() => controls.setVisible(false))
    expect(box.style.bottom).toBe("11.6%")
    act(() => controls.setVisible(true))
    expect(box.style.bottom).toBe("11.6%")

    expect(uses("moves")).toBe(0)
    expect(uses("control_shows")).toBe(1)
  })

  it("keeps a position the reader put higher than that", () => {
    const store = storeInArm("test", 30)
    const box = renderBox(store, { subtitlePositionExperiment: true })
    expect(box.style.bottom).toBe("30%")

    act(() => controls.setVisible(false))
    expect(box.style.bottom).toBe("30%")
  })

  it("makes room as before until the controls have been seen, then holds still", () => {
    controls.initiallyVisible = false
    const store = storeInArm("test")
    const box = renderBox(store, { subtitlePositionExperiment: true })
    expect(box.style.bottom).toBe("10%")

    act(() => controls.setVisible(true))
    expect(box.style.bottom).toBe("11.6%")
    act(() => controls.setVisible(false))
    expect(box.style.bottom).toBe("11.6%")
  })

  it("doesn't apply on a player the experiment doesn't cover", () => {
    const store = storeInArm("test")
    const box = renderBox(store)
    expect(box.style.bottom).toBe("20%")

    act(() => controls.setVisible(false))
    expect(box.style.bottom).toBe("10%")
  })

  it("drags from where the box is seen, and never below the controls", () => {
    const store = storeInArm("test")
    const box = renderBox(store, { subtitlePositionExperiment: true })
    // Low in the player, so the drag stays in the lower half.
    box.getBoundingClientRect = () =>
      ({ top: 400, bottom: 440, height: 40, left: 0, right: 800, width: 800 }) as DOMRect
    const handle = box.firstElementChild as HTMLElement
    handle.setPointerCapture = () => {}

    // Down 100px (20%): it stops just above the controls, where it already was. Nothing
    // moved, so the reader's 10% stays saved and no drag counts.
    pointer(handle, "pointerdown", 300)
    pointer(handle, "pointermove", 400)
    expect(box.style.bottom).toBe("11.6%")
    pointer(handle, "pointerup", 400)
    expect(store.get(subtitlesPositionAtom)).toEqual({ anchor: "bottom", percent: 10 })
    expect(store.get(configFieldsAtomMap.videoSubtitles).position).toEqual({
      anchor: "bottom",
      percent: 10,
    })
    expect(uses("drags")).toBe(0)

    // Up 100px from there: 20% above where it was seen, not where it was saved.
    pointer(handle, "pointerdown", 300)
    pointer(handle, "pointermove", 200)
    expect(box.style.bottom).toBe("31.6%")
    act(() => controls.setVisible(false))
    expect(box.style.bottom).toBe("31.6%")
    pointer(handle, "pointerup", 200)

    expect(store.get(subtitlesPositionAtom)).toEqual({ anchor: "bottom", percent: 31.6 })
    expect(store.get(configFieldsAtomMap.videoSubtitles).position).toEqual({
      anchor: "bottom",
      percent: 31.6,
    })
    expect(uses("drags")).toBe(1)
  })

  it("keeps the saved position through a twitch of the handle", () => {
    const store = storeInArm("test")
    const box = renderBox(store, { subtitlePositionExperiment: true })
    box.getBoundingClientRect = () =>
      ({ top: 400, bottom: 440, height: 40, left: 0, right: 800, width: 800 }) as DOMRect
    const handle = box.firstElementChild as HTMLElement
    handle.setPointerCapture = () => {}

    pointer(handle, "pointerdown", 300)
    pointer(handle, "pointermove", 300)
    pointer(handle, "pointerup", 300)

    expect(box.style.bottom).toBe("11.6%")
    expect(store.get(subtitlesPositionAtom)).toEqual({ anchor: "bottom", percent: 10 })
    expect(uses("drags")).toBe(0)
  })

  it("counts no controls shown and no move when the box mounts with the controls up", () => {
    // Turning the subtitles back on from the controls: the box mounts unmeasured, then
    // measures the controls already up.
    for (const variant of ["control", "test"] as const) {
      controls.measureOnMount = true
      const store = storeInArm(variant)
      const box = renderBox(store, { subtitlePositionExperiment: true })
      expect(box.style.bottom).toBe(variant === "test" ? "11.6%" : "20%")
      expect(uses("control_shows")).toBe(0)
      expect(uses("moves")).toBe(0)

      act(() => controls.setVisible(false))
      act(() => controls.setVisible(true))
      expect(uses("control_shows")).toBe(1)
      expect(uses("moves")).toBe(variant === "test" ? 0 : 2)
      document.body.replaceChildren()
      countSubtitleUse.mockReset()
    }
  })
})
