// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { markActiveCourseraPlayer } from "@/utils/subtitles/video-id"
import { CourseraSubtitlesFetcher, watchCourseraTrackChoices } from ".."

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

// As the reader does: the player shows the track, and the click lands on its name in the menu.
function pickInPlayer(picked: ReturnType<typeof track>, ...others: ReturnType<typeof track>[]) {
  picked.mode = "showing"
  for (const other of others) other.mode = "disabled"
  markActiveCourseraPlayer()
  const menu = document.createElement("div")
  menu.dataset.testid = "settingsMenuPopup"
  menu.innerHTML = `<ul role="menu"><li role="menuitemradio"><div>${picked.label}</div></li></ul>`
  document.body.append(menu)
  menu.querySelector("div")!.click()
  menu.remove()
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

  it("reads the track the reader picked in the player, and follows them to another", async () => {
    openLecture("picked-course")
    answerCourseLanguage("en")
    const english = track("en", "hello")
    const chinese = track("zh-CN", "你好", "disabled")
    const german = track("de", "hallo", "disabled")
    mountPlayer(english, chinese, german)
    const unwatch = watchCourseraTrackChoices()
    const fetcher = new CourseraSubtitlesFetcher()

    pickInPlayer(chinese, english, german)
    await expect(fetcher.fetch()).resolves.toEqual([{ text: "你好", start: 0, end: 1000 }])
    expect(fetcher.getSourceLanguage()).toBe("zh-CN")
    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(true)

    pickInPlayer(german, english, chinese)
    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(false)
    await expect(fetcher.fetch()).resolves.toEqual([{ text: "hallo", start: 0, end: 1000 }])

    // Subtitles turned off in the player: back to the course's own language.
    german.mode = "disabled"
    await expect(fetcher.fetch()).resolves.toEqual([{ text: "hello", start: 0, end: 1000 }])
    unwatch()
  })

  it("counts a pick made with the keyboard", async () => {
    openLecture("keyboard-course")
    answerCourseLanguage("en")
    const english = track("en", "hello")
    const german = track("de", "hallo", "showing")
    mountPlayer(english, german)
    const unwatch = watchCourseraTrackChoices()
    markActiveCourseraPlayer()

    document.body.insertAdjacentHTML(
      "beforeend",
      `<div data-testid="settingsMenuPopup"><li role="menuitemradio">de</li></div>`,
    )
    document
      .querySelector("[data-testid=settingsMenuPopup] li")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))

    await expect(new CourseraSubtitlesFetcher().fetch()).resolves.toEqual([
      { text: "hallo", start: 0, end: 1000 },
    ])
    unwatch()
  })

  it("does not take another option of the settings menu for a subtitle pick", async () => {
    openLecture("audio-course")
    answerCourseLanguage("en")
    const english = track("en", "hello")
    const german = track("de", "hallo", "showing")
    mountPlayer(english, german)
    const unwatch = watchCourseraTrackChoices()
    markActiveCourseraPlayer()

    document.body.insertAdjacentHTML(
      "beforeend",
      `<div data-testid="settingsMenuPopup"><li role="menuitemradio">Deutsch (KI-generiert)</li></div>`,
    )
    document.querySelector<HTMLElement>("[data-testid=settingsMenuPopup] li")!.click()

    await expect(new CourseraSubtitlesFetcher().fetch()).resolves.toEqual([
      { text: "hello", start: 0, end: 1000 },
    ])
    unwatch()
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
