import { GOOGLE_TRANSLATE_PROVIDER_ID, MICROSOFT_TRANSLATE_PROVIDER_ID } from "@read-frog/providers"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"

const isGoogleTranslateReachableMock = vi.fn<() => Promise<boolean>>()

vi.mock("@read-frog/providers/translate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@read-frog/providers/translate")>()),
  isGoogleTranslateReachable: isGoogleTranslateReachableMock,
}))

const { getFreeTranslateProviderId } = await import("../free-translate-provider")

describe("getFreeTranslateProviderId", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    isGoogleTranslateReachableMock.mockReset()
  })

  it("picks Google where the probe reaches it", async () => {
    isGoogleTranslateReachableMock.mockResolvedValue(true)

    await expect(getFreeTranslateProviderId()).resolves.toBe(GOOGLE_TRANSLATE_PROVIDER_ID)
  })

  it("falls back to Microsoft where Google is blocked", async () => {
    isGoogleTranslateReachableMock.mockResolvedValue(false)

    await expect(getFreeTranslateProviderId()).resolves.toBe(MICROSOFT_TRANSLATE_PROVIDER_ID)
  })

  it("probes once a session", async () => {
    isGoogleTranslateReachableMock.mockResolvedValue(false)

    await getFreeTranslateProviderId()
    isGoogleTranslateReachableMock.mockResolvedValue(true)

    await expect(getFreeTranslateProviderId()).resolves.toBe(MICROSOFT_TRANSLATE_PROVIDER_ID)
    expect(isGoogleTranslateReachableMock).toHaveBeenCalledTimes(1)
  })
})
