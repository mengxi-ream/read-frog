// @vitest-environment jsdom

import type { Plan } from "@/components/badges/plan-badge"
import type { TTSConfig } from "@/types/config/tts"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_TTS_CONFIG } from "@/utils/constants/tts"
import { VoiceSection } from ".."

const { ttsAtom, setTTSConfigMock, testState } = vi.hoisted(() => ({
  ttsAtom: {},
  setTTSConfigMock: vi.fn<(value: Partial<TTSConfig>) => Promise<void>>(),
  testState: {
    tts: null as TTSConfig | null,
    plan: undefined as Plan | null | undefined,
  },
}))

vi.mock("jotai", () => ({
  useAtom: (atom: object) => {
    if (atom !== ttsAtom || !testState.tts) throw new Error("Unexpected atom")
    return [testState.tts, setTTSConfigMock]
  },
}))

vi.mock("@/utils/atoms/config", () => ({
  configFieldsAtomMap: { tts: ttsAtom },
}))

vi.mock("@/components/user-account-menu/shared", () => ({
  useResolvedAccountPlan: () => testState.plan,
}))

vi.mock("@/components/badges/upgrade-plan-badge", () => ({
  UpgradePlanBadge: ({ plan }: { plan: string }) => <span>{`upgrade-to-${plan}`}</span>,
}))

vi.mock("../language-voice-item", () => ({ LanguageVoiceItem: () => null }))
vi.mock("../voice-combobox", () => ({ TTSVoiceCombobox: () => null }))

function readFrogVoiceSwitch() {
  return screen.getByRole("switch", { name: "options.tts.voice.readFrog.title" })
}

describe("Read Frog voice switch", () => {
  beforeEach(() => {
    testState.tts = structuredClone(DEFAULT_TTS_CONFIG)
    testState.plan = undefined
    setTTSConfigMock.mockReset()
    setTTSConfigMock.mockResolvedValue()
  })

  for (const plan of ["pro", "ultra"] as const) {
    it(`turns the Read Frog voice on for a ${plan} account`, () => {
      testState.plan = plan

      render(<VoiceSection />)
      fireEvent.click(readFrogVoiceSwitch())

      expect(setTTSConfigMock).toHaveBeenCalledExactlyOnceWith({ useReadFrogVoice: true })
      expect(screen.getByText("Pro")).toBeInTheDocument()
      expect(screen.queryByText(/upgrade-to-/)).toBeNull()
    })
  }

  it("keeps the Pro badge visible when a paid account has the switch on", () => {
    testState.plan = "pro"
    testState.tts = { ...testState.tts!, useReadFrogVoice: true }

    render(<VoiceSection />)

    expect(screen.getByText("Pro")).toBeInTheDocument()
    expect(readFrogVoiceSwitch()).toHaveAttribute("aria-checked", "true")
    expect(readFrogVoiceSwitch()).toHaveAccessibleDescription(
      "options.tts.voice.readFrog.description",
    )
  })

  for (const plan of ["free", null] as const) {
    it(`locks it off with the upgrade badge for ${plan ?? "a signed-out reader"}`, () => {
      testState.plan = plan
      // Turned on while the account was paid; it no longer applies.
      testState.tts = { ...testState.tts!, useReadFrogVoice: true }

      render(<VoiceSection />)
      fireEvent.click(readFrogVoiceSwitch())

      expect(readFrogVoiceSwitch()).toHaveAttribute("aria-checked", "false")
      expect(setTTSConfigMock).not.toHaveBeenCalled()
      expect(screen.getByText("upgrade-to-pro")).toBeInTheDocument()
    })
  }

  it("shows the Pro badge and keeps the switch locked while the plan loads", () => {
    render(<VoiceSection />)
    fireEvent.click(readFrogVoiceSwitch())

    expect(setTTSConfigMock).not.toHaveBeenCalled()
    expect(screen.getByText("Pro")).toBeInTheDocument()
    expect(screen.queryByText(/upgrade-to-/)).toBeNull()
  })
})
