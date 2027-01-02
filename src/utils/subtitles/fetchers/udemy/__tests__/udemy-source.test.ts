// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NoSubtitlesError } from "@/utils/subtitles/errors"
import { udemyTrackSource, watchUdemyTrackChoices } from ".."
import { TrackSubtitlesFetcher } from "../../track"

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/sleep", () => ({ sleep: () => Promise.resolve() }))

const VTT = "WEBVTT\r\nKind: captions\r\n\r\n00:00:01.980 --> 00:00:06.320\r\nIn this lecture\r\n"

function caption(locale_id: string, source: "manual" | "auto", status = 1, video_label?: string) {
  return {
    locale_id,
    source,
    status,
    url: `https://vtt-c.udemycdn.com/1/${locale_id}/${source}.vtt`,
    video_label,
  }
}

// Udemy's captions menu: the first item turns captions off, and one item is selected.
function mountCaptionsMenu(selected: string, ...labels: string[]) {
  const items = ["Off", ...labels].map(
    (label) =>
      `<li><button role="menuitemradio" aria-checked="${label === selected}">${label}</button></li>`,
  )
  document.body.innerHTML = `<div data-purpose="captions-dropdown-menu"><div class="menu--scrollable-tracks--9qy3Y"><ul>${items.join("")}</ul></div></div>`
}

function clickCaption(label: string) {
  const buttons = [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")]
  for (const button of buttons) {
    button.setAttribute("aria-checked", String(button.textContent === label))
  }
  buttons.find((button) => button.textContent === label)!.click()
}

let course: unknown
let lecture: unknown
let vttResponse: () => Response
const fetchMock = vi.fn<(input: string | URL) => Promise<Response>>()
const hrefOf = (input: string | URL) => new URL(input, window.location.origin).href
let slugCount = 0
let slug = ""

beforeEach(() => {
  // Each test gets its own course, so the per-slug cache never carries over.
  slug = `course-${++slugCount}`
  window.history.replaceState(null, "", `/course/${slug}/learn/lecture/7`)
  course = { id: 42, locale: { locale: "en_IN" } }
  lecture = { asset: { captions: [caption("es_ES", "manual"), caption("en_IN", "manual")] } }
  vttResponse = () => new Response(VTT)
  fetchMock.mockImplementation(async (input) => {
    const { pathname } = new URL(hrefOf(input))
    if (pathname === `/api-2.0/courses/${slug}/`) return Response.json(course)
    if (pathname === "/api-2.0/users/me/subscribed-courses/42/lectures/7/") {
      return Response.json(lecture)
    }
    return vttResponse()
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  document.body.innerHTML = ""
})

function load() {
  return udemyTrackSource.load(`${slug}/7`)
}

function downloadedCaption(): string | undefined {
  return fetchMock.mock.calls
    .map(([input]) => hrefOf(input))
    .find((href) => href.startsWith("https://vtt-c.udemycdn.com/"))
}

describe("udemyTrackSource", () => {
  it("keys the track by the course and lecture in the url", () => {
    expect(udemyTrackSource.currentKey()).toBe(`${slug}/7`)
  })

  it("loads the uploaded caption in the course's own language", async () => {
    await expect(load()).resolves.toEqual({
      language: "en-IN",
      fragments: [{ text: "In this lecture", start: 1980, end: 6320 }],
    })
    expect(downloadedCaption()).toBe("https://vtt-c.udemycdn.com/1/en_IN/manual.vtt")
  })

  it("loads the caption the reader picked in the player, and follows them to another", async () => {
    lecture = {
      asset: {
        captions: [
          caption("en_IN", "manual", 1, "English"),
          caption("zh_CN", "auto", 1, "Chinese [Auto]"),
          caption("es_ES", "auto", 1, "Spanish [Auto]"),
        ],
      },
    }
    mountCaptionsMenu("English", "English", "Chinese [Auto]", "Spanish [Auto]")
    const unwatch = watchUdemyTrackChoices()

    clickCaption("Chinese [Auto]")
    const chineseKey = udemyTrackSource.currentKey()!
    await expect(udemyTrackSource.load(chineseKey)).resolves.toMatchObject({ language: "zh-CN" })

    clickCaption("Spanish [Auto]")
    const spanishKey = udemyTrackSource.currentKey()!
    expect(spanishKey).not.toBe(chineseKey)
    await expect(udemyTrackSource.load(spanishKey)).resolves.toMatchObject({ language: "es-ES" })

    clickCaption("Off")
    expect(udemyTrackSource.currentKey()).toBe(`${slug}/7`)
    unwatch()
  })

  it("keeps the reader's pick while the menu shows its settings instead of the captions", () => {
    mountCaptionsMenu("English", "English", "Chinese [Auto]")
    const unwatch = watchUdemyTrackChoices()
    clickCaption("Chinese [Auto]")
    const pickedKey = udemyTrackSource.currentKey()

    document.body.innerHTML = `<div data-purpose="captions-dropdown-menu"><ul><li><button role="menuitemradio" aria-checked="true">100%</button></li><li><button role="menuitemradio" aria-checked="false">150%</button></li></ul></div>`
    document.querySelectorAll<HTMLElement>("[role=menuitemradio]")[1]!.click()

    expect(udemyTrackSource.currentKey()).toBe(pickedKey)
    unwatch()
  })

  it("keeps its own choice for a caption Udemy selected without the reader", async () => {
    lecture = {
      asset: {
        captions: [
          caption("en_IN", "manual", 1, "English"),
          caption("zh_CN", "auto", 1, "Chinese [Auto]"),
        ],
      },
    }
    mountCaptionsMenu("Chinese [Auto]", "English", "Chinese [Auto]")
    const unwatch = watchUdemyTrackChoices()

    expect(udemyTrackSource.currentKey()).toBe(`${slug}/7`)
    await expect(load()).resolves.toMatchObject({ language: "en-IN" })

    // A pick stops counting once the player selects another caption on its own, for good.
    clickCaption("Chinese [Auto]")
    mountCaptionsMenu("English", "English", "Chinese [Auto]")
    expect(udemyTrackSource.currentKey()).toBe(`${slug}/7`)
    document.body.innerHTML = ""
    expect(udemyTrackSource.currentKey()).toBe(`${slug}/7`)
    unwatch()
  })

  it("reads a file that starts with a byte order mark", async () => {
    vttResponse = () => new Response(String.fromCharCode(0xfeff) + VTT)

    await expect(load()).resolves.toMatchObject({ fragments: [{ text: "In this lecture" }] })
  })

  it("takes the automatic caption in the course's language over an uploaded translation", async () => {
    lecture = { asset: { captions: [caption("es_ES", "manual"), caption("en_US", "auto")] } }

    await expect(load()).resolves.toMatchObject({ language: "en-US" })
  })

  it("falls back to an uploaded caption, then to any, when none is in the course's language", async () => {
    lecture = { asset: { captions: [caption("ar_SA", "auto"), caption("es_ES", "manual")] } }
    await expect(load()).resolves.toMatchObject({ language: "es-ES" })

    lecture = { asset: { captions: [caption("ar_SA", "auto")] } }
    await expect(load()).resolves.toMatchObject({ language: "ar-SA" })
  })

  it("skips captions Udemy has not finished", async () => {
    lecture = { asset: { captions: [caption("en_IN", "manual", 0), caption("en_IN", "auto")] } }

    await expect(load()).resolves.toMatchObject({ language: "en-IN" })
    expect(downloadedCaption()).toBe("https://vtt-c.udemycdn.com/1/en_IN/auto.vtt")
  })

  it("reads a caption whose language comes as a locale code or a locale object", async () => {
    const { locale_id: _english, ...english } = caption("en_IN", "manual")
    const { locale_id: _spanish, ...spanish } = caption("es_ES", "manual")
    lecture = {
      asset: {
        captions: [
          { ...spanish, locale: "es_ES" },
          { ...english, locale: { locale: "en_IN" } },
        ],
      },
    }

    await expect(load()).resolves.toMatchObject({ language: "en-IN" })
    expect(downloadedCaption()).toBe("https://vtt-c.udemycdn.com/1/en_IN/manual.vtt")
  })

  it("asks for the course once per page", async () => {
    await load()
    await load()

    const courseCalls = fetchMock.mock.calls.filter(([input]) =>
      hrefOf(input).startsWith(`${window.location.origin}/api-2.0/courses/${slug}/`),
    )
    expect(courseCalls).toHaveLength(1)
  })

  it("reports no subtitles when the lecture has none", async () => {
    lecture = { asset: { captions: [] } }

    await expect(load()).rejects.toBeInstanceOf(NoSubtitlesError)
  })

  it("asks again when Udemy drops a request", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))

    await expect(load()).resolves.toMatchObject({ language: "en-IN" })
    // The course twice, then the lecture and its caption file.
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it("reports a load failure when the course, the lecture or the file cannot be had", async () => {
    course = { detail: "Not found." }
    await expect(load()).rejects.toThrow("subtitles.errors.trackFileNotLoaded")

    course = { id: 42, locale: { locale: "en_IN" } }
    lecture = { detail: "You do not have permission to perform this action." }
    await expect(load()).rejects.toThrow("subtitles.errors.trackFileNotLoaded")

    lecture = { asset: { captions: [caption("en_IN", "manual")] } }
    vttResponse = () => new Response("forbidden", { status: 403 })
    await expect(load()).rejects.toThrow("subtitles.errors.trackFileNotLoaded")

    vttResponse = () => new Response("<html>Sign in</html>")
    await expect(load()).rejects.toThrow("subtitles.errors.trackFileNotLoaded")
  })

  it("takes an uploaded caption in the language the reader wants, and no automatic one", async () => {
    const fetcher = new TrackSubtitlesFetcher(udemyTrackSource, async () => ({
      tag: "zh-Hant",
      isLanguageOf: async () => true,
    }))
    lecture = { asset: { captions: [caption("en_IN", "manual"), caption("zh_TW", "auto")] } }
    await fetcher.fetch()
    expect(fetcher.getSourceLanguage()).toBe("en-IN")

    fetcher.cleanup()
    lecture = { asset: { captions: [caption("en_IN", "manual"), caption("zh_TW", "manual")] } }
    await fetcher.fetch()
    expect(fetcher.getSourceLanguage()).toBe("zh-TW")
  })
})
