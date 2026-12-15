// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CourseraSubtitlesFetcher } from ".."

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))

function track(language: string, text: string, mode: TextTrackMode = "hidden") {
  return {
    kind: "captions",
    label: language,
    language,
    mode,
    cues: [{ startTime: 0, endTime: 1, text }],
  }
}

function mountPlayer(...tracks: ReturnType<typeof track>[]) {
  const textTracks = Object.assign(tracks, {
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  document.body.innerHTML = `<div data-testid="playerContainer"><video src="https://example.com/video.mp4"></video></div>`
  Object.defineProperty(document.querySelector("video"), "textTracks", { value: textTracks })
}

function answerCourseLanguage(language: string | null) {
  const fetchMock = vi.fn<(input: URL) => Promise<Response>>(async () =>
    language
      ? Response.json({ elements: [{ primaryLanguageCodes: [language] }] })
      : new Response(null, { status: 404 }),
  )
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

function openLecture(courseSlug: string) {
  window.history.pushState({}, "", `/learn/${courseSlug}/lecture/MUaTD/some-lecture`)
}

beforeEach(() => {
  vi.useFakeTimers()
  window.history.pushState({}, "", "/")
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ""
})

describe("CourseraSubtitlesFetcher", () => {
  it("reuses a lab video's cues while its source changes, and not once Coursera replaces it", async () => {
    window.history.pushState({}, "", "/learn/cache-course/ungradedLab/id/name/lab")
    answerCourseLanguage("es")
    const spanish = track("es", "first")
    mountPlayer(spanish)
    const video = document.querySelector("video")!
    const fetcher = new CourseraSubtitlesFetcher()
    await expect(fetcher.fetch()).resolves.toEqual([{ text: "first", start: 0, end: 1000 }])

    spanish.cues[0]!.text = "second"
    video.setAttribute("src", "https://example.com/video.mp4?token=b")
    await expect(fetcher.fetch()).resolves.toEqual([{ text: "first", start: 0, end: 1000 }])

    const replacement = document.createElement("video")
    replacement.setAttribute("src", "https://example.com/video.mp4?token=b")
    Object.defineProperty(replacement, "textTracks", { value: video.textTracks })
    video.replaceWith(replacement)
    await expect(fetcher.fetch()).resolves.toEqual([{ text: "second", start: 0, end: 1000 }])
  })

  it("uses the lab's course slug to select the source track", async () => {
    const slug = "software-testing-fundamentals-and-methodologies"
    window.history.pushState(
      {},
      "",
      `/learn/${slug}/ungradedLab/PVNTX/adopting-the-testing-mindset/lab`,
    )
    const fetchMock = answerCourseLanguage("es")
    mountPlayer(track("en", "hello", "showing"), track("es", "hola"))

    await expect(new CourseraSubtitlesFetcher().fetch()).resolves.toEqual([
      { text: "hola", start: 0, end: 1000 },
    ])
    expect(fetchMock.mock.calls[0]?.[0].searchParams.get("slug")).toBe(slug)
  })

  it("reads the course's own language, not the translation the player shows", async () => {
    openLecture("spanish-course")
    const fetchMock = answerCourseLanguage("es")
    mountPlayer(track("en", "hello", "showing"), track("es", "hola"))

    const fetcher = new CourseraSubtitlesFetcher()
    await expect(fetcher.fetch()).resolves.toEqual([{ text: "hola", start: 0, end: 1000 }])
    expect(fetcher.getSourceLanguage()).toBe("es")

    await new CourseraSubtitlesFetcher().fetch()
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0]?.[0].searchParams.get("slug")).toBe("spanish-course")
  })

  it("finds the video of a player Coursera replaced, before the next check", async () => {
    openLecture("replaced-course")
    answerCourseLanguage("en")
    const english = track("en", "hello")
    mountPlayer(english)
    const fetcher = new CourseraSubtitlesFetcher()
    await fetcher.fetch()

    const textTracks = document.querySelector("video")!.textTracks
    document.body.innerHTML = `<div data-testid="playerContainer"><video src="https://example.com/next.mp4"></video></div>`
    Object.defineProperty(document.querySelector("video"), "textTracks", { value: textTracks })

    await expect(fetcher.fetch()).resolves.toEqual([{ text: "hello", start: 0, end: 1000 }])
  })

  it("matches a regional track to the course's language", async () => {
    openLecture("portuguese-course")
    answerCourseLanguage("pt")
    mountPlayer(track("en", "hello"), track("pt-BR", "olá"))

    await expect(new CourseraSubtitlesFetcher().fetch()).resolves.toEqual([
      { text: "olá", start: 0, end: 1000 },
    ])
  })

  it("falls back to English when the course's language cannot be read", async () => {
    openLecture("unknown-course")
    answerCourseLanguage(null)
    mountPlayer(track("de", "hallo"), track("en", "hello"))

    await expect(new CourseraSubtitlesFetcher().fetch()).resolves.toEqual([
      { text: "hello", start: 0, end: 1000 },
    ])
  })
})
