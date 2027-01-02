import type { SubtitlesTrack, SubtitlesTrackSource } from "../track"
import type { WantedTracks } from "../wanted-tracks"
import { z } from "zod"
import { NoSubtitlesError, TrackFileNotLoadedError } from "@/utils/subtitles/errors"
import { getUdemyLectureId, parseUdemyLectureId } from "@/utils/subtitles/video-id"
import { fetchWithRetry, readJson, readText } from "../fetch-with-retry"
import { parseWebVtt } from "../vtt"

const courseSchema = z.object({ id: z.number(), locale: z.object({ locale: z.string() }) })

type Course = z.infer<typeof courseSchema>

const lectureSchema = z.object({ asset: z.object({ captions: z.array(z.unknown()) }) })

const captionFields = {
  source: z.string(),
  // 1 is a caption Udemy finished processing.
  status: z.literal(1),
  url: z.string().nonempty(),
  // The caption's name in the player's menu, in the language of Udemy's interface.
  video_label: z.string().optional(),
}

// Udemy names the language `locale_id` or `locale`, a code or an object, by the fields it serves.
const captionSchema = z.union([
  z.object({ ...captionFields, locale_id: z.string() }),
  z
    .object({ ...captionFields, locale: z.union([z.string(), z.object({ locale: z.string() })]) })
    .transform(({ locale, ...caption }) => ({
      ...caption,
      locale_id: typeof locale === "string" ? locale : locale.locale,
    })),
])

type Caption = z.infer<typeof captionSchema>

// The captions menu swaps this list for its settings views, whose options have the same role.
const PLAYER_TRACK_LIST_SELECTOR =
  '[data-purpose="captions-dropdown-menu"] [class*="scrollable-tracks"]'
const PLAYER_TRACK_ITEM_SELECTOR = `${PLAYER_TRACK_LIST_SELECTOR} [role="menuitemradio"]`
// A lecture id never holds a line break, so one separates it from the picked caption's name.
const TRACK_KEY_SEPARATOR = "\n"

// Udemy can select a caption on its own, so only one the reader clicked in the menu counts as
// their pick. Udemy keeps the selection from lecture to lecture, and so does this.
let pickedLabel: string | null = null

function rememberPlayerPick(event: Event) {
  const target = event.target instanceof Element ? event.target : null
  const item = target?.closest(PLAYER_TRACK_ITEM_SELECTOR)
  if (!item) return
  // The menu's first item turns captions off.
  const turnsCaptionsOff = !item.closest("li")?.previousElementSibling
  pickedLabel = turnsCaptionsOff ? null : item.textContent.trim()
}

/** Starts on page load, so a pick made before subtitles are turned on still counts. */
export function watchUdemyTrackChoices(): () => void {
  // Capture, so the player cannot stop the click before it reaches us.
  document.addEventListener("click", rememberPlayerPick, true)
  return () => {
    document.removeEventListener("click", rememberPlayerPick, true)
    pickedLabel = null
  }
}

function getPlayerPickedLabel(): string | null {
  // Without the list on the page nothing says the selection changed, so the pick stands.
  if (pickedLabel === null || !document.querySelector(PLAYER_TRACK_LIST_SELECTOR)) {
    return pickedLabel
  }
  const selected = document.querySelector(`${PLAYER_TRACK_ITEM_SELECTOR}[aria-checked="true"]`)
  // Forgotten, or the pick would count again each time the list leaves the page.
  if (selected?.textContent.trim() !== pickedLabel) pickedLabel = null
  return pickedLabel
}

// A slug names one course for good, so its id and language are asked once per page.
const courseBySlug = new Map<string, Course>()

async function getJson(path: string): Promise<unknown> {
  return readJson(await fetchWithRetry(new URL(path, window.location.origin)))
}

async function getCourse(slug: string): Promise<Course | null> {
  const cached = courseBySlug.get(slug)
  if (cached) return cached

  const parsed = courseSchema.safeParse(
    await getJson(`/api-2.0/courses/${slug}/?fields[course]=id,locale`),
  )
  if (!parsed.success) return null
  courseBySlug.set(slug, parsed.data)
  return parsed.data
}

function languageOf(locale: string): string {
  return locale.split("_")[0] ?? locale
}

function parseCaptions(captions: unknown[]): Caption[] {
  return captions.flatMap((caption) => {
    const parsed = captionSchema.safeParse(caption)
    return parsed.success ? [parsed.data] : []
  })
}

function isUploaded(caption: Caption): boolean {
  return caption.source === "manual"
}

function labelOf(caption: Caption): string {
  return caption.locale_id.replace("_", "-")
}

// After the reader's pick: the other languages Udemy offers are machine translations of the
// course's own, so a caption in that language comes first, the uploaded one before the automatic.
function pickCaption(
  ready: Caption[],
  courseLocale: string,
  isPicked: (caption: Caption) => boolean,
): Caption | null {
  const courseLanguage = languageOf(courseLocale)
  const preferUploaded = (list: Caption[]) => list.find(isUploaded) ?? list[0]
  return (
    ready.find(isPicked) ??
    preferUploaded(ready.filter((caption) => languageOf(caption.locale_id) === courseLanguage)) ??
    preferUploaded(ready) ??
    null
  )
}

// The pick is in the key, so picking another caption in the player's menu loads that one, unless
// there is one in the wanted language.
function currentTrackKey(): string | null {
  const lecture = getUdemyLectureId()
  if (lecture === null) return null
  const playerPickedLabel = getPlayerPickedLabel()
  return playerPickedLabel ? [lecture, playerPickedLabel].join(TRACK_KEY_SEPARATOR) : lecture
}

async function loadTrack(key: string, wantedTracks?: WantedTracks): Promise<SubtitlesTrack> {
  const [lecture = "", playerPickedLabel = null] = key.split(TRACK_KEY_SEPARATOR)
  const { courseSlug, lectureId } = parseUdemyLectureId(lecture)

  const course = await getCourse(courseSlug)
  if (!course) throw new TrackFileNotLoadedError()

  const parsedLecture = lectureSchema.safeParse(
    await getJson(
      `/api-2.0/users/me/subscribed-courses/${course.id}/lectures/${lectureId}/?fields[lecture]=asset&fields[asset]=captions`,
    ),
  )
  if (!parsedLecture.success) throw new TrackFileNotLoadedError()

  const captions = parseCaptions(parsedLecture.data.asset.captions)
  const isPicked = (caption: Caption) =>
    !!playerPickedLabel && caption.video_label === playerPickedLabel
  const caption =
    wantedTracks?.pick(captions.filter(isUploaded), { getLabel: labelOf, isPicked }) ??
    pickCaption(captions, course.locale.locale, isPicked)
  if (!caption) throw new NoSubtitlesError()

  // `text()` drops a leading byte order mark, so a WebVTT file starts with its signature here.
  const vtt = await readText(await fetchWithRetry(caption.url))
  if (!vtt?.startsWith("WEBVTT")) throw new TrackFileNotLoadedError()

  return { language: labelOf(caption), fragments: parseWebVtt(vtt) }
}

export const udemyTrackSource: SubtitlesTrackSource = {
  currentKey: currentTrackKey,
  load: loadTrack,
}
