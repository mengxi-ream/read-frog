// @vitest-environment jsdom

import type { Config } from "@/types/config/config"
import { render } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { formatHotkeyParts } from "@/utils/os"
import { InputTranslationPreview } from "../input-translation-preview"

const { inputTranslationAtom, languageAtom, testState } = vi.hoisted(() => ({
  inputTranslationAtom: {},
  languageAtom: {},
  testState: {
    inputTranslation: null as Config["inputTranslation"] | null,
  },
}))

vi.mock("jotai", () => ({
  useAtomValue: (atom: object) => {
    if (atom === inputTranslationAtom) return testState.inputTranslation
    if (atom === languageAtom) return DEFAULT_CONFIG.language
    throw new Error("Unexpected atom")
  },
}))

vi.mock("@/utils/atoms/config", () => ({
  configFieldsAtomMap: {
    inputTranslation: inputTranslationAtom,
    language: languageAtom,
  },
}))

function renderKeys() {
  const { container } = render(<InputTranslationPreview />)
  return [...container.querySelectorAll('[data-slot="kbd"]')]
}

describe("input translation preview", () => {
  beforeEach(() => {
    testState.inputTranslation = structuredClone(DEFAULT_CONFIG.inputTranslation)
  })

  it("presses three spaces when three spaces run it", () => {
    testState.inputTranslation!.hotkey = "tripleSpace"
    const keys = renderKeys()
    expect(keys).toHaveLength(3)
    expect(keys.every((key) => key.querySelector("svg"))).toBe(true)
  })

  it("presses the custom shortcut's keys when it has one", () => {
    testState.inputTranslation!.hotkey = "custom"
    testState.inputTranslation!.shortcut = "Alt+Shift+I"
    expect(renderKeys().map((key) => key.textContent)).toEqual(formatHotkeyParts("Alt+Shift+I"))
  })

  it("draws no keys for a cleared custom shortcut, which runs nothing", () => {
    testState.inputTranslation!.hotkey = "custom"
    testState.inputTranslation!.shortcut = ""
    expect(renderKeys()).toHaveLength(0)
  })
})
