// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DownloadSourceSubtitles } from "../download-source-subtitles"

const mocks = vi.hoisted(() => ({
  downloadSourceSubtitles: vi.fn<() => Promise<void>>(),
  addToast: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("../../../subtitles-ui-context", () => ({
  useSubtitlesUI: () => ({ downloadSourceSubtitles: mocks.downloadSourceSubtitles }),
}))
vi.mock("@/components/ui/base-ui/toast", () => ({ toastManager: { add: mocks.addToast } }))

describe("download source subtitles", () => {
  afterEach(() => {
    vi.clearAllMocks()
    cleanup()
  })

  it("shows why a download failed", async () => {
    mocks.downloadSourceSubtitles.mockRejectedValueOnce(new Error("subtitles.errors.http404"))
    render(<DownloadSourceSubtitles />)

    fireEvent.click(screen.getByRole("button"))

    await vi.waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledExactlyOnceWith({
        type: "error",
        title: "subtitles.errors.http404",
      }),
    )
  })

  it("stays quiet when the video changed during the download", async () => {
    mocks.downloadSourceSubtitles.mockRejectedValueOnce(
      new DOMException("Subtitle load superseded", "AbortError"),
    )
    render(<DownloadSourceSubtitles />)

    fireEvent.click(screen.getByRole("button"))

    await vi.waitFor(() => expect(screen.getByRole("button")).toBeEnabled())
    expect(mocks.addToast).not.toHaveBeenCalled()
  })
})
