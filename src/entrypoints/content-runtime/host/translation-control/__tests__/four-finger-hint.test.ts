// @vitest-environment jsdom
import type { MockInstance } from "vitest"
import type { Config } from "@/types/config/config"
import type { PageGesture } from "@/types/config/translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { toastManager } from "@/components/ui/base-ui/toast"
import { getLocalConfig, setLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { isFourFingerTapTaken } from "@/utils/four-finger-tap"
import { PageTranslationManager } from "../page-translation"

vi.mock("@/utils/side-panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/side-panel")>()),
  isPhoneOrTabletBrowser: () => true,
}))

/**
 * Eight four-finger taps as Firefox told a page of them on a phone whose system has gestures with
 * three fingers: when each finger came down, and when all of them were called off.
 */
const ON_SUCH_A_PHONE = [
  { down: [0, 8, 8], cancel: 9 },
  { down: [1985, 1998, 1998], cancel: 2000 },
  { down: [4338, 4338, 4345, 4345], cancel: 4346 },
  { down: [5389, 5389, 5410, 5410], cancel: 5411 },
  { down: [7321, 7336, 7358], cancel: 7359 },
  { down: [8319, 8328, 8328], cancel: 8329 },
  { down: [10126, 10126, 10126], cancel: 10130 },
  { down: [10703, 10709, 10725], cancel: 10727 },
]
const ONCE = [ON_SUCH_A_PHONE[0]!]

function toTouch(id: number, dy = 0): Touch {
  const x = 60 + id * 70
  return { identifier: id, clientX: x, clientY: 300, screenX: x, screenY: 300 + dy } as Touch
}

function send(type: string, changedTouches: Touch[], touches: Touch[]) {
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
  document.body.dispatchEvent(Object.assign(event, { changedTouches, touches }))
}

function tapWithFour() {
  const fingers = [0, 1, 2, 3].map((id) => toTouch(id))
  send("touchstart", fingers, fingers)
  send("touchend", fingers, [])
}

describe("the offer of another gesture for the page", () => {
  let stop: () => void
  let startedAt: number
  let add: MockInstance<typeof toastManager.add>

  const at = async (ms: number) =>
    vi.advanceTimersByTimeAsync(Math.max(0, startedAt + ms - performance.now()))

  /** Until the toast would have come. The storage takes real time. */
  async function wait() {
    await vi.advanceTimersByTimeAsync(5000)
    for (let turns = 0; turns < 5; turns++) await new Promise((resolve) => setImmediate(resolve))
  }

  async function replay(tries: { down: number[]; cancel: number }[]) {
    startedAt = performance.now()
    for (const { down, cancel } of tries) {
      const fingers: Touch[] = []
      for (const [id, landsAt] of down.entries()) {
        await at(landsAt)
        fingers.push(toTouch(id))
        send("touchstart", [fingers[id]!], fingers)
      }
      await at(cancel)
      send("touchcancel", fingers, [])
    }
    await wait()
  }

  async function useGesture(page: PageGesture, enabled = true) {
    const { pageTranslation } = DEFAULT_CONFIG
    const gestures = { ...pageTranslation.gestures, page }
    const config: Config = {
      ...DEFAULT_CONFIG,
      pageTranslation: { ...pageTranslation, enabled, gestures },
    }
    await setLocalConfig(config)
  }

  beforeEach(async () => {
    fakeBrowser.reset()
    add = vi.spyOn(toastManager, "add")
    await useGesture("fourFingerTap")
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] })
    const manager = new PageTranslationManager()
    vi.spyOn(manager, "start").mockResolvedValue()
    stop = manager.registerPageTranslationTriggers()
  })

  afterEach(() => {
    stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("offers another gesture once, which its button sets for the page alone", async () => {
    await replay(ON_SUCH_A_PHONE)
    await replay(ON_SUCH_A_PHONE)
    expect(add).toHaveBeenCalledOnce()
    expect(await isFourFingerTapTaken()).toBe(true)
    expect((await getLocalConfig())!.pageTranslation.gestures.page).toBe("fourFingerTap")

    add.mock.calls[0]![0].actionProps!.onClick!({} as never)
    await vi.waitFor(async () =>
      expect((await getLocalConfig())!.pageTranslation.gestures).toEqual({
        ...DEFAULT_CONFIG.pageTranslation.gestures,
        page: "twoFingerDoubleTap",
      }),
    )
  })

  it.each([
    ["the second time, with three fingers seen", ON_SUCH_A_PHONE.slice(0, 2)],
    ["the first time, with four", ON_SUCH_A_PHONE.slice(2, 3)],
  ])("finds it out %s", async (_, tries) => {
    await replay(tries)
    expect(add).toHaveBeenCalledOnce()
  })

  it("takes three fingers now and then for the phone's own gesture, as for a screenshot", async () => {
    await replay(ONCE)
    await replay(ONCE)
    expect(add).not.toHaveBeenCalled()
  })

  it("is not made once more after a four-finger tap has worked, and the settings know of that", async () => {
    await replay(ON_SUCH_A_PHONE)
    tapWithFour()
    await wait()
    expect(await isFourFingerTapTaken()).toBe(false)

    await replay(ON_SUCH_A_PHONE)
    expect(add).toHaveBeenCalledOnce()
  })

  it("is not made where the next four-finger tap works", async () => {
    const fingers = [0, 1, 2, 3].map((id) => toTouch(id))
    send("touchstart", fingers, fingers)
    send("touchcancel", fingers, [])
    await vi.advanceTimersByTimeAsync(600)
    tapWithFour()
    await wait()
    expect(add).not.toHaveBeenCalled()
    expect(await isFourFingerTapTaken()).toBe(false)
  })

  it.each<[string, () => Promise<void> | void]>([
    ["four-finger taps that work", tapWithFour],
    [
      "two fingers that scroll or pinch, which the browser takes over",
      () => {
        const fingers = [0, 1].map((id) => toTouch(id))
        send("touchstart", fingers, fingers)
        send("touchcancel", fingers, [])
      },
    ],
    [
      "four fingers that had moved",
      () => {
        const fingers = [0, 1, 2, 3].map((id) => toTouch(id))
        const moved = [0, 1, 2, 3].map((id) => toTouch(id, 60))
        send("touchstart", fingers, fingers)
        send("touchmove", moved, moved)
        send("touchcancel", moved, [])
      },
    ],
    [
      "four fingers that had been down for a while",
      async () => {
        const fingers = [0, 1, 2, 3].map((id) => toTouch(id))
        send("touchstart", fingers, fingers)
        await vi.advanceTimersByTimeAsync(300)
        send("touchcancel", fingers, [])
      },
    ],
  ])("says nothing of %s", async (_, touch) => {
    for (let times = 0; times < 3; times++) {
      await touch()
      await vi.advanceTimersByTimeAsync(600)
    }
    await wait()
    expect(add).not.toHaveBeenCalled()
  })

  it.each<[string, () => Promise<void> | void]>([
    ["has another gesture for the page", async () => useGesture("twoFingerDoubleTap")],
    ["has page translation turned off", async () => useGesture("fourFingerTap", false)],
    [
      "has left the page by then, as with a gesture to change apps",
      () => void vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden"),
    ],
  ])("says nothing to a reader who %s, and can still do so later", async (_, set) => {
    await set()
    await replay(ON_SUCH_A_PHONE)
    expect(add).not.toHaveBeenCalled()
    expect(await isFourFingerTapTaken()).toBe(false)
  })
})
