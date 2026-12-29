import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  enrollNewInstall,
  readPopupModeSwitchEnrollment,
} from "@/utils/experiments/popup-mode-switch"
import { setupPopupModeSwitchHandler } from "../popup-mode-switch"

const { handlers, captureMock } = vi.hoisted(() => ({
  handlers: new Map<string, () => Promise<void>>(),
  captureMock: vi.fn<(event: unknown) => Promise<boolean>>(),
}))

vi.mock("@/utils/message", () => ({
  onMessage: (type: string, handler: () => Promise<void>) => {
    handlers.set(type, handler)
  },
}))
vi.mock("../analytics", () => ({
  captureExperimentExposedInBackground: (event: unknown) => captureMock(event),
}))

const drawTestArm = () => enrollNewInstall(0, () => 0.9)
const popupShows = () => handlers.get("popupModeSwitchShown")!()

beforeEach(() => {
  fakeBrowser.reset()
  captureMock.mockReset().mockResolvedValue(true)
  setupPopupModeSwitchHandler()
})

describe("the popup-mode-switch exposure", () => {
  it("goes out once for an install, even with two popups opened together", async () => {
    await drawTestArm()

    await Promise.all([popupShows(), popupShows()])
    await popupShows()

    expect(captureMock).toHaveBeenCalledExactlyOnceWith({
      event: "experiment_exposed",
      properties: {
        experiment: "popup-mode-switch",
        variant: "test",
        "$feature/popup-mode-switch": "test",
      },
    })
    expect(await readPopupModeSwitchEnrollment()).toEqual({ variant: "test", exposed: true })
  })

  it("never goes out for an install without an arm", async () => {
    await popupShows()

    expect(captureMock).not.toHaveBeenCalled()
  })

  it("goes out the next time when it could not go out the first", async () => {
    await drawTestArm()
    captureMock.mockResolvedValueOnce(false)

    await popupShows()
    expect(await readPopupModeSwitchEnrollment()).toEqual({ variant: "test", exposed: false })

    await popupShows()
    expect(captureMock).toHaveBeenCalledTimes(2)
    expect(await readPopupModeSwitchEnrollment()).toEqual({ variant: "test", exposed: true })
  })

  it("is not held up by one that failed before it", async () => {
    await drawTestArm()
    captureMock.mockRejectedValueOnce(new Error("storage unavailable"))

    const failed = popupShows()
    const next = popupShows()

    await expect(failed).rejects.toThrow("storage unavailable")
    await next
    expect(await readPopupModeSwitchEnrollment()).toEqual({ variant: "test", exposed: true })
  })
})
