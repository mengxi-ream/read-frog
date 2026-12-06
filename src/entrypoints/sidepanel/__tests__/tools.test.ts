import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { getSidePanelTools } from "../tools"

describe("getSidePanelTools", () => {
  it("shows chat, translate and review, top to bottom", () => {
    expect(getSidePanelTools(DEFAULT_CONFIG).map((tool) => tool.id)).toEqual([
      "chat",
      "translate",
      "review",
    ])
  })

  it("leaves Translate out while simple mode has the Translation Hub off", () => {
    const config = structuredClone(DEFAULT_CONFIG)
    config.translationHub.enabled = false

    expect(getSidePanelTools(config).map((tool) => tool.id)).toEqual(["chat", "review"])
  })
})
