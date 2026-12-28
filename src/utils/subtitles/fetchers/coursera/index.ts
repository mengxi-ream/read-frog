import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { z } from "zod"
import {
  COURSERA_ACTIVE_VIDEO_SELECTOR,
  COURSERA_SETTINGS_MENU_OPTION_SELECTOR,
} from "@/utils/constants/subtitles"
import {
  getCourseraVideoItemId,
  getCourseraVideoItemIdFromUrl,
  markActiveCourseraPlayer,
  parseCourseraVideoItemId,
} from "@/utils/subtitles/video-id"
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

function currentCourseSlug(): string {
  const videoItemId = getCourseraVideoItemIdFromUrl(window.location.href)
  return videoItemId ? parseCourseraVideoItemId(videoItemId).courseSlug : ""
}

function currentCourseLanguage(): string {
  return languageBySlug.get(currentCourseSlug()) ?? "en"
}

// Coursera lists a track for every language it offers, most of them translations of the course's
// own, and none says which one that is; the course does.
export function isCourseraSourceTrack(track: Pick<TextTrack, "language">): boolean {
  return baseLanguage(track.language) === baseLanguage(currentCourseLanguage())
}

// Coursera can show a track on its own, so only a language the reader chose in the player's menu
// counts as their pick. Coursera keeps it from lecture to lecture, and so does this.
let pickedLanguage: string | null = null

function rememberPlayerPick(event: Event) {
  // The menu's options are list items, which a key press does not click.
  if (event instanceof KeyboardEvent && event.key !== "Enter" && event.key !== " ") return
  const target = event.target instanceof Element ? event.target : null
  const label = target?.closest(COURSERA_SETTINGS_MENU_OPTION_SELECTOR)?.textContent.trim()
  if (!label) return
  // The settings menu lists audio and quality the same way; only a subtitle option names a track.
  const video = document.querySelector<HTMLVideoElement>(COURSERA_ACTIVE_VIDEO_SELECTOR)
  const track = Array.from(video?.textTracks ?? []).find((item) => item.label === label)
  if (track) pickedLanguage = track.language
}

/** Starts on page load, so a pick made before subtitles are turned on still counts. */
export function watchCourseraTrackChoices(): () => void {
  // Capture, so the player cannot stop the click before it reaches us.
  document.addEventListener("click", rememberPlayerPick, true)
  document.addEventListener("keydown", rememberPlayerPick, true)
  return () => {
    document.removeEventListener("click", rememberPlayerPick, true)
    document.removeEventListener("keydown", rememberPlayerPick, true)
    pickedLanguage = null
  }
}

/**
 * Reads the track the reader picked in the player while the player shows it, else the track in
 * the course's language, once that language is known.
 */
export class CourseraSubtitlesFetcher extends TextTrackFetcher {
  constructor() {
    super({
      resolveVideo: () => markActiveCourseraPlayer()?.querySelector("video") ?? null,
      getVideoId: getCourseraVideoItemId,
      isSourceTrack: isCourseraSourceTrack,
      isPlayerPick: (track) => track.language === pickedLanguage,
    })
  }

  override async fetch(): Promise<SubtitlesFragment[]> {
    const slug = currentCourseSlug()
    if (slug) await loadCourseLanguage(slug)
    return super.fetch()
  }
}
