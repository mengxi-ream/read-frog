// @vitest-environment jsdom
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Provider as JotaiProvider } from "jotai"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { TranscriptSection } from ".."
import {
  currentSubtitleAtom,
  currentVideoIdAtom,
  isVideoPendingAtom,
  sourceTrackAtom,
  subtitlesStore,
  translatedTrackAtom,
} from "../../../../../atoms"
import { SubtitlesUIContext } from "../../../../subtitles-ui-context"

const CUES: SubtitlesFragment[] = [
  { text: "first line", start: 0, end: 1000 },
  { text: "second line", start: 1000, end: 2000 },
  { text: "third line", start: 2000, end: 3000 },
]

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn<() => void>()
  window.matchMedia = vi.fn<() => MediaQueryList>().mockReturnValue({
    matches: false,
  } as MediaQueryList)
})

function renderTranscript({ preloaded = true }: { preloaded?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const ensureSourceTrackPublished = vi.fn<() => Promise<void>>(async () => {
    subtitlesStore.set(sourceTrackAtom, CUES)
  })

  act(() => {
    subtitlesStore.set(currentVideoIdAtom, "video-1")
    subtitlesStore.set(translatedTrackAtom, [])
    subtitlesStore.set(sourceTrackAtom, preloaded ? CUES : [])
    subtitlesStore.set(currentSubtitleAtom, null)
  })

  render(
    <JotaiProvider store={subtitlesStore}>
      <QueryClientProvider client={client}>
        <SubtitlesUIContext
          value={
            {
              ensureSourceTrackPublished,
            } as never
          }
        >
          <div data-slot="scroll-area">
            <div data-slot="scroll-area-viewport" tabIndex={0}>
              <TranscriptSection />
            </div>
            <div data-slot="scroll-area-scrollbar" />
          </div>
        </SubtitlesUIContext>
      </QueryClientProvider>
    </JotaiProvider>,
  )

  return { ensureSourceTrackPublished }
}

function show(line: SubtitlesFragment | null) {
  act(() => {
    subtitlesStore.set(currentSubtitleAtom, line)
  })
}

afterEach(() => {
  cleanup()
  act(() => {
    subtitlesStore.set(sourceTrackAtom, [])
    subtitlesStore.set(translatedTrackAtom, [])
    subtitlesStore.set(currentSubtitleAtom, null)
  })
})

describe("transcriptSection", () => {
  it("marks no row while the video shows none", () => {
    renderTranscript()

    show(CUES[1]!)
    expect(document.querySelector("[aria-current]")).not.toBeNull()
    show(null)

    expect(document.querySelector("[aria-current]")).toBeNull()
  })

  it("follows playback after the track arrives from the query", async () => {
    renderTranscript({ preloaded: false })

    await screen.findByText("second line")
    show(CUES[1]!)

    const current = document.querySelector("[aria-current]")
    expect(current?.textContent).toContain("second line")
  })

  it("reloads the track when it is emptied without a video change", async () => {
    const { ensureSourceTrackPublished } = renderTranscript({ preloaded: false })

    await screen.findByText("second line")
    expect(ensureSourceTrackPublished).toHaveBeenCalledTimes(1)

    act(() => {
      subtitlesStore.set(sourceTrackAtom, [])
    })

    await screen.findByText("second line")
    expect(ensureSourceTrackPublished).toHaveBeenCalledTimes(2)
  })

  it("says there is nothing on a page without a video, and not on the way to one", async () => {
    const { ensureSourceTrackPublished } = renderTranscript()
    const empty = () => screen.queryByText("subtitles.sidebar.transcript.emptyTitle")

    await act(async () => {
      subtitlesStore.set(currentVideoIdAtom, null)
      subtitlesStore.set(isVideoPendingAtom, true)
      subtitlesStore.set(sourceTrackAtom, [])
    })
    expect(empty()).toBeNull()

    await act(async () => {
      subtitlesStore.set(isVideoPendingAtom, false)
    })
    expect(empty()).not.toBeNull()
    expect(ensureSourceTrackPublished).not.toHaveBeenCalled()
  })

  it("loads nothing between two videos, while the source is still the last one's", async () => {
    const { ensureSourceTrackPublished } = renderTranscript()

    act(() => {
      subtitlesStore.set(currentVideoIdAtom, null)
      subtitlesStore.set(sourceTrackAtom, [])
    })
    await act(async () => {})
    expect(ensureSourceTrackPublished).not.toHaveBeenCalled()

    act(() => {
      subtitlesStore.set(currentVideoIdAtom, "video-2")
    })
    await screen.findByText("second line")
    expect(ensureSourceTrackPublished).toHaveBeenCalledOnce()
  })

  it("says nothing of a video gone back to while its lines load again", async () => {
    const { ensureSourceTrackPublished } = renderTranscript({ preloaded: false })
    await screen.findByText("second line")
    const openVideo = (videoId: string) =>
      act(async () => {
        subtitlesStore.set(currentVideoIdAtom, videoId)
        subtitlesStore.set(sourceTrackAtom, [])
      })
    await openVideo("video-2")
    await screen.findByText("second line")

    ensureSourceTrackPublished.mockReturnValue(new Promise(() => {}))
    await openVideo("video-1")

    expect(ensureSourceTrackPublished).toHaveBeenCalledTimes(3)
    expect(screen.queryByText("subtitles.sidebar.transcript.emptyTitle")).toBeNull()
  })

  it("stops following when a scroll key lands on the viewport", () => {
    renderTranscript()

    // The viewport is the transcript's ancestor, so a handler on the
    // transcript itself would never see keys aimed at it.
    fireEvent.keyDown(document.querySelector('[data-slot="scroll-area-viewport"]')!, {
      key: "PageDown",
    })

    expect(screen.getByText("subtitles.sidebar.transcript.backToCurrent")).toBeTruthy()
  })

  it("stops following when the scrollbar is grabbed", () => {
    renderTranscript()

    fireEvent.pointerDown(document.querySelector('[data-slot="scroll-area-scrollbar"]')!)

    expect(screen.getByText("subtitles.sidebar.transcript.backToCurrent")).toBeTruthy()
  })

  it("follows the next video even after the reader scrolled away from this one", () => {
    renderTranscript()
    fireEvent.keyDown(document.querySelector('[data-slot="scroll-area-viewport"]')!, {
      key: "PageDown",
    })
    expect(screen.getByText("subtitles.sidebar.transcript.backToCurrent")).toBeTruthy()

    act(() => {
      subtitlesStore.set(currentVideoIdAtom, "video-2")
    })

    expect(screen.queryByText("subtitles.sidebar.transcript.backToCurrent")).toBeNull()
  })
})
