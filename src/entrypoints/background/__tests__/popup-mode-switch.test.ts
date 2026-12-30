import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  enrollNewInstall,
  readPopupModeSwitchEnrollment,
} from "@/utils/experiments/popup-mode-switch"
import { setupPopupModeSwitchHandler } from "../popup-mode-switch"

type Handler = (message: { data: { armShown: boolean } }) => Promise<void>

const { handlers, captureMock, refreshMock } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  captureMock: vi.fn<(event: unknown) => Promise<boolean>>(),
  refreshMock: vi.fn<() => Promise<void>>(),
}))

vi.mock("@/utils/message", () => ({
  onMessage: (type: string, handler: Handler) => {
    handlers.set(type, handler)
  },
}))
vi.mock("../extension-experiments", () => ({ refreshExtensionExperiments: () => refreshMock() }))
vi.mock("../analytics", () => ({
  captureExperimentExposedInBackground: (event: unknown) => captureMock(event),
}))

const drawTestArm = () => enrollNewInstall(0, () => 0.9)
const popupShows = (armShown = true) =>
  handlers.get("popupModeSwitchShown")!({ data: { armShown } })

beforeEach(() => {
  fakeBrowser.reset()
  captureMock.mockReset().mockResolvedValue(true)
  refreshMock.mockReset().mockResolvedValue(undefined)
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

  it("waits until the popup shows the arm, not the icon it shows until the experiment runs", async () => {
    await drawTestArm()

    await popupShows(false)
    expect(captureMock).not.toHaveBeenCalled()
    expect(await readPopupModeSwitchEnrollment()).toEqual({ variant: "test", exposed: false })

    await popupShows()
    expect(captureMock).toHaveBeenCalledTimes(1)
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

  it("is not held up by an API that never answers", async () => {
    await drawTestArm()
    refreshMock.mockReturnValue(new Promise(() => {}))

    await popupShows()

    expect(captureMock).toHaveBeenCalledTimes(1)
  })
})

describe("whether the popup-mode-switch experiment runs", () => {
  it.each([true, false])("is asked each time the popup opens (arm shown: %s)", async (armShown) => {
    await popupShows(armShown)

    expect(refreshMock).toHaveBeenCalledTimes(1)
  })
})
