// @vitest-environment jsdom

import type { Config } from "@/types/config/config"
import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { ContextMenuPreview } from "../context-menu-preview"

const { configAtom, testState } = vi.hoisted(() => ({
  configAtom: {},
  testState: {
    config: null as Config | null,
  },
}))

vi.mock("jotai", () => ({
  useAtomValue: (atom: object) => {
    if (atom !== configAtom || !testState.config) {
      throw new Error("Unexpected atom")
    }
    return testState.config
  },
}))

vi.mock("@/utils/atoms/config", () => ({ configAtom }))

describe("context menu preview", () => {
  beforeEach(() => {
    testState.config = structuredClone(DEFAULT_CONFIG)
  })

  it("names Read Frog's submenu as the browser does, in the browser's language", () => {
    const getMessage = vi.spyOn(browser.i18n, "getMessage").mockReturnValue("Read Frog (browser)")

    render(<ContextMenuPreview />)

    expect(getMessage).toHaveBeenCalledWith("extName")
    expect(screen.getByRole("img")).toHaveTextContent("Read Frog (browser)")
  })
})
