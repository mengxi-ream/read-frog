// @vitest-environment jsdom

import type { Config } from "@/types/config/config"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { DisplaySection } from "../display"

const { selectionToolbarAtom, setSelectionToolbarMock, testState } = vi.hoisted(() => ({
  selectionToolbarAtom: {},
  setSelectionToolbarMock: vi.fn<(value: Partial<Config["selectionToolbar"]>) => Promise<void>>(),
  testState: {
    config: null as Config | null,
  },
}))

function currentConfig() {
  if (!testState.config) {
    throw new Error("No config")
  }
  return testState.config
}

vi.mock("jotai", () => ({
  useAtom: (atom: object) => {
    if (atom !== selectionToolbarAtom) {
      throw new Error("Unexpected atom")
    }
    return [currentConfig().selectionToolbar, setSelectionToolbarMock]
  },
}))

vi.mock("@/utils/atoms/config", () => ({
  configFieldsAtomMap: {
    selectionToolbar: selectionToolbarAtom,
  },
}))

describe("selection toolbar page sections", () => {
  beforeEach(() => {
    testState.config = structuredClone(DEFAULT_CONFIG)
    setSelectionToolbarMock.mockReset()
    setSelectionToolbarMock.mockResolvedValue()
  })

  it("adds a disabled site without dropping the rest of the toolbar config", () => {
    const { selectionToolbar } = currentConfig()

    render(<DisplaySection />)

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "example.com" } })
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })

    expect(setSelectionToolbarMock).toHaveBeenCalledWith({
      ...selectionToolbar,
      // Stored exactly as typed: `example.com` is a pattern with a meaning of
      // its own, and the list must say what the user wrote.
      disabledSelectionToolbarPatterns: [
        "example.com",
        ...selectionToolbar.disabledSelectionToolbarPatterns,
      ],
    })
  })
})
