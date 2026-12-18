// @vitest-environment jsdom

import type { Config } from "@/types/config/config"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { GeneralSettings } from "../general-settings"

const { videoSubtitlesAtom, setVideoSubtitlesMock, testState } = vi.hoisted(() => ({
  videoSubtitlesAtom: {},
  setVideoSubtitlesMock: vi.fn<(value: Config["videoSubtitles"]) => Promise<void>>(),
  testState: {
    videoSubtitles: null as Config["videoSubtitles"] | null,
  },
}))

vi.mock("jotai", () => ({
  useAtom: (atom: object) => {
    if (atom !== videoSubtitlesAtom || !testState.videoSubtitles) {
      throw new Error("Unexpected atom")
    }
    return [testState.videoSubtitles, setVideoSubtitlesMock]
  },
}))

vi.mock("@/utils/atoms/config", () => ({
  configFieldsAtomMap: {
    videoSubtitles: videoSubtitlesAtom,
  },
}))

const LABEL = "options.videoSubtitles.style.keepStillWhenControlsAppear"

function lastWrittenStyle() {
  return setVideoSubtitlesMock.mock.lastCall![0].style
}

describe("the General card's keep still switch", () => {
  beforeEach(() => {
    testState.videoSubtitles = structuredClone(DEFAULT_CONFIG.videoSubtitles)
    setVideoSubtitlesMock.mockReset()
    setVideoSubtitlesMock.mockResolvedValue()
  })

  it("is off by default and turns keeping still on, in every display mode", () => {
    testState.videoSubtitles!.style.displayMode = "originalOnly"
    render(<GeneralSettings />)

    const keepStill = screen.getByRole("switch", { name: LABEL })
    expect(keepStill).not.toBeChecked()

    fireEvent.click(keepStill)
    expect(lastWrittenStyle().keepStillWhenControlsAppear).toBe(true)
  })

  it("is turned off by the card's reset", () => {
    testState.videoSubtitles!.style.keepStillWhenControlsAppear = true
    render(<GeneralSettings />)
    expect(screen.getByRole("switch", { name: LABEL })).toBeChecked()

    fireEvent.click(screen.getByRole("button"))

    expect(lastWrittenStyle().keepStillWhenControlsAppear).toBe(false)
  })
})
