import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { getLocalConfig } from "../storage"

describe("getLocalConfig", () => {
  beforeEach(() => {
    fakeBrowser.reset()
  })

  it("gives the same object until the stored config changes, for the caches that go by it", async () => {
    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, structuredClone(DEFAULT_CONFIG))
    const config = await getLocalConfig()
    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, structuredClone(DEFAULT_CONFIG))
    expect(await getLocalConfig()).toBe(config)

    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, {
      ...DEFAULT_CONFIG,
      language: { ...DEFAULT_CONFIG.language, targetCode: "ja" },
    })
    expect((await getLocalConfig())?.language.targetCode).toBe("ja")
  })
})
