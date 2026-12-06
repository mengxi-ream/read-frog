import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { migrate } from "../../migration-scripts/v140-to-v141"

describe("v140-to-v141 migration", () => {
  it("changes nothing: v141 only stops checking references and name uniqueness", () => {
    const config = { providersConfig: [{ id: "openai-default", name: "OpenAI" }] }
    expect(migrate(config)).toBe(config)
  })

  it("leaves a config the v141 schema accepts with a dangling reference and repeated names", () => {
    const [firstProvider] = DEFAULT_CONFIG.providersConfig
    if (!firstProvider) {
      throw new Error("The default config has no provider")
    }
    const config = {
      ...DEFAULT_CONFIG,
      providersConfig: [
        ...DEFAULT_CONFIG.providersConfig,
        { ...firstProvider, id: "copy-of-first" },
      ],
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, providerId: "no-such-provider" },
    }
    const parsed = configSchema.safeParse(migrate(structuredClone(config)))
    expect(parsed.success).toBe(true)
    expect(parsed.data?.pageTranslation.providerId).toBe("no-such-provider")
    expect(parsed.data?.providersConfig.at(-1)?.name).toBe(firstProvider.name)
  })
})
