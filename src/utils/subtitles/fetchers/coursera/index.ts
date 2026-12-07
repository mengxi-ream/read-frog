import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { z } from "zod"
import { COURSERA_PLAYER_SELECTOR } from "@/utils/constants/subtitles"
import { getCourseraLectureId, parseCourseraLectureId } from "@/utils/subtitles/video-id"
import { fetchWithRetry, readJson } from "../fetch-with-retry"
import { TextTrackFetcher } from "../text-track"

const coursesSchema = z.object({
  elements: z.array(z.object({ primaryLanguageCodes: z.array(z.string()) })),
})

// A slug names one course for good, so its language is asked once per page.
const languageBySlug = new Map<string, string>()

async function loadCourseLanguage(slug: string): Promise<void> {
  if (languageBySlug.has(slug)) return

  const url = new URL("/api/onDemandCourses.v1", window.location.origin)
  url.search = new URLSearchParams({ q: "slug", slug, fields: "primaryLanguageCodes" }).toString()
  const parsed = coursesSchema.safeParse(await readJson(await fetchWithRetry(url)))
  const language = parsed.success ? parsed.data.elements[0]?.primaryLanguageCodes[0] : undefined
  if (language) languageBySlug.set(slug, language)
}

function baseLanguage(language: string): string {
  return language.split("-")[0]?.toLowerCase() ?? ""
}

function currentCourseLanguage(): string {
  const lectureId = getCourseraLectureId()
  const slug = lectureId ? parseCourseraLectureId(lectureId).courseSlug : ""
  return languageBySlug.get(slug) ?? "en"
}

// Coursera lists a track for every language it offers, most of them translations of the course's
// own, and none says which one that is; the course does.
export function isCourseraSourceTrack(track: Pick<TextTrack, "language">): boolean {
  return baseLanguage(track.language) === baseLanguage(currentCourseLanguage())
}

/** Reads the player's track in the course's language, once that language is known. */
export class CourseraSubtitlesFetcher extends TextTrackFetcher {
  constructor() {
    super({
      resolveVideo: () =>
        document.querySelector<HTMLVideoElement>(`${COURSERA_PLAYER_SELECTOR} video`),
      getVideoId: getCourseraLectureId,
      isSourceTrack: isCourseraSourceTrack,
    })
  }

  override async fetch(): Promise<SubtitlesFragment[]> {
    const lectureId = getCourseraLectureId()
    if (lectureId) await loadCourseLanguage(parseCourseraLectureId(lectureId).courseSlug)
    return super.fetch()
  }
}
