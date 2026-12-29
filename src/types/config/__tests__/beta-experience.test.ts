import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"

// A browser on a build that kept cloud sync in the beta reads a config with no
// `cloudSync` as its Beta off, and stops syncing (beta-experience.ts).
describe("betaExperience.cloudSync", () => {
  it.each([true, false])("keeps a stored %s when the config is read and written back", (on) => {
    const parsed = configSchema.parse({ ...DEFAULT_CONFIG, betaExperience: { cloudSync: on } })

    expect(parsed.betaExperience.cloudSync).toBe(on)
  })
})
