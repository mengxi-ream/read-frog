import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import {
  enrollNewInstall,
  POPUP_MODE_SWITCH_ENROLLMENT_ENDS_AT,
  readPopupModeSwitchEnrollment,
} from "../popup-mode-switch"

const analytics = vi.hoisted(() => ({ onByDefault: true }))

vi.mock("@/utils/constants/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/constants/analytics")>()),
  get DEFAULT_ANALYTICS_ENABLED() {
    return analytics.onByDefault
  },
}))

const LAST_MOMENT = POPUP_MODE_SWITCH_ENROLLMENT_ENDS_AT - 1

beforeEach(() => {
  fakeBrowser.reset()
  analytics.onByDefault = true
})

describe("enrollNewInstall", () => {
  it("draws each arm half the time, not yet seen", async () => {
    await enrollNewInstall(LAST_MOMENT, () => 0.4999)
    expect(await readPopupModeSwitchEnrollment()).toEqual({ variant: "control", exposed: false })

    await enrollNewInstall(LAST_MOMENT, () => 0.5)
    expect(await readPopupModeSwitchEnrollment()).toEqual({ variant: "test", exposed: false })
  })

  it("draws none once enrolment has ended", async () => {
    await enrollNewInstall(POPUP_MODE_SWITCH_ENROLLMENT_ENDS_AT)

    expect(await readPopupModeSwitchEnrollment()).toBeNull()
  })

  it("draws none where analytics is off until someone turns it on", async () => {
    analytics.onByDefault = false

    await enrollNewInstall(LAST_MOMENT)

    expect(await readPopupModeSwitchEnrollment()).toBeNull()
  })
})

describe("readPopupModeSwitchEnrollment", () => {
  it("takes a record it can't read as taking no part", async () => {
    await storage.setItem("local:popupModeSwitch", { variant: "test-b", exposed: false })

    expect(await readPopupModeSwitchEnrollment()).toBeNull()
  })
})
