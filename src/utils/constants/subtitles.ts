import type { SubtitlesPlatform } from "@/types/config/subtitles"

// Timing constants
export const NAVIGATION_HANDLER_DELAY = 1000
export const FETCH_CHECK_INTERVAL = 100
export const FETCH_SUBTITLES_TIMEOUT = 10_000
export const MAX_GAP_MS = 2_000
export const PAUSE_TIMEOUT_MS = 1_000
export const PLAYER_WATCH_POLL_INTERVAL_MS = 1000
// How long the pointer rests on the subtitles before pause-on-hover pauses the video,
// so a pointer passing over them on its way to the controls does not.
export const HOVER_PAUSE_DELAY_MS = 500
// A subtitle host can drop a request and answer the next, so a file is asked for this often.
export const TRACK_FETCH_ATTEMPTS = 3
export const TRACK_FETCH_RETRY_DELAY_MS = 500

// Segmentation constants
export const MAX_WORDS = 15
export const MAX_CHARS_CJK = 30
// The longest cue AI segmentation may leave. Also the length it may recut AI subtitles to: their
// server gives a whole sentence one cue up to 122 columns, or 46 Chinese, Japanese or Korean
// characters, so a lower limit would cut sentences the server had kept whole. Thai, Lao, Khmer
// and Burmese put no spaces between words either, but take one column a character.
export const LONGEST_CUE_WORDS = 24
export const LONGEST_CUE_CHARS_CJK = 46
export const LONGEST_CUE_CHARS_THAI = 122
export const SENTENCE_END_PATTERN = /[,.。?？！!；;…؟۔\n]$/
export const MIN_STANDALONE_CUE_DURATION_MS = 1000

// On-demand translation constants
export const TRANSLATION_BATCH_SIZE = 5
export const TRANSLATE_LOOK_AHEAD_MS = 30_000
export const PROCESS_LOOK_AHEAD_MS = 60_000
export const MAX_LOOKAHEAD_RATE = 4
// A line this close to showing (scaled with playback rate) without its translation gets a
// machine one meanwhile; a few hundred milliseconds of Microsoft land before it shows.
export const MACHINE_PLACEHOLDER_LEAD_MS = 1_500
// A failed batch goes again this long after it failed, or as soon as another batch comes back:
// a provider that is down is asked every 10 s instead of in a loop, and a paused or short
// video, which sends no new batch, still gets its lines once the provider is back.
export const FAILED_BATCH_RETRY_MS = 10_000
// Requests wait this long after a seek starts, and another seek meanwhile starts the wait
// again: a held seek key, a seek every 30–90 ms, then sends once, for where it lands, instead
// of a look-ahead window for every place it passes. Only time tells it from separate seeks.
export const SEEK_SETTLE_MS = 200
// What failed goes again once the video has played on this long after a pause: play and pause
// in quick succession, or a drag along the progress bar, send once at most, and only if the
// video ends up playing.
export const PLAY_RETRY_SETTLE_MS = 500

// DOM IDs
export const READ_FROG_SUBTITLES_UI_HOST_ID = "read-frog-subtitles-ui-host"
export const TRANSLATE_BUTTON_CONTAINER_ID = "read-frog-subtitles-translate-button-container"
export const SUBTITLES_SIDEBAR_HOST_ID = "read-frog-subtitles-sidebar-host"
export const SUBTITLES_MENU_SHEET_HOST_ID = "read-frog-subtitles-menu-sheet-host"
export const HIDE_NATIVE_CAPTIONS_STYLE_ID = "read-frog-hide-native-captions"

export const DEFAULT_SUBTITLES_UI_Z_INDEX = 60

// Class names
export const SUBTITLES_VIEW_CLASS = "read-frog-subtitles-view"
// The box the two subtitle lines sit in. Everything else about it is Tailwind utilities, but
// custom CSS needs a name it can hold on to, so this one is part of the public contract.
export const SUBTITLES_BOX_CLASS = "read-frog-subtitles-box"
export const STATE_MESSAGE_CLASS = "read-frog-subtitles-state-message"
export const TRANSLATE_BUTTON_CLASS = "read-frog-subtitles-translate-button"

// YouTube specific
export const YOUTUBE_WATCH_URL_PATTERN = "youtube.com/watch"
export const YOUTUBE_EMBED_PATH_PATTERN = /\/embed\/[^/?]+/
export const YOUTUBE_SHORTS_PATH_PATTERN = /\/shorts\/[^/?]+/
export const YOUTUBE_LIVE_PATH_PATTERN = /\/live\/[^/?]+/
export const YOUTUBE_NAVIGATE_START_EVENT = "yt-navigate-start"
export const YOUTUBE_NAVIGATE_FINISH_EVENT = "yt-navigate-finish"
// The phone site has no `yt-navigate-*`. Its own "state-navigatestart" comes before the address
// changes, so a navigation to another video can't be told by it.
export const YOUTUBE_PHONE_NAVIGATE_START_EVENT = "state-change"
export const YOUTUBE_PHONE_NAVIGATE_FINISH_EVENT = "state-navigateend"
export const YOUTUBE_NATIVE_SUBTITLES_CLASS = ".ytp-caption-window-container"
export const PLAYER_DATA_REQUEST_TYPE = "READ_FROG_GET_PLAYER_DATA"
export const PLAYER_DATA_RESPONSE_TYPE = "READ_FROG_PLAYER_DATA"
// The player is on the requested video but has not received its player response yet.
export const PLAYER_RESPONSE_PENDING_ERROR = "PLAYER_RESPONSE_PENDING"
export const WAIT_TIMEDTEXT_REQUEST_TYPE = "READ_FROG_WAIT_TIMEDTEXT"
export const WAIT_TIMEDTEXT_RESPONSE_TYPE = "READ_FROG_TIMEDTEXT_READY"
export const TIMEDTEXT_WAIT_TIMEOUT_MS = 5000
export const ENSURE_SUBTITLES_REQUEST_TYPE = "READ_FROG_ENSURE_SUBTITLES"
export const ENSURE_SUBTITLES_RESPONSE_TYPE = "READ_FROG_ENSURE_SUBTITLES_DONE"
export const TURN_OFF_SUBTITLES_REQUEST_TYPE = "READ_FROG_TURN_OFF_SUBTITLES"
export const TURN_OFF_SUBTITLES_RESPONSE_TYPE = "READ_FROG_TURN_OFF_SUBTITLES_DONE"
// Sent by the page script unasked, each time the player picks a caption track.
export const CAPTION_TRACK_PICKED_TYPE = "READ_FROG_CAPTION_TRACK_PICKED"
export const POST_MESSAGE_TIMEOUT_MS = 6000

// TextTrack mechanism
export const TEXT_TRACK_CUE_WAIT_TIMEOUT_MS = 8000
export const TEXT_TRACK_CUE_POLL_INTERVAL_MS = 100
export const TEXT_TRACK_NATIVE_REHIDE_DELAY_MS = 500

// x.com specific
export const XCOM_PLAYER_CONTAINER_ATTRIBUTE = "data-read-frog-xcom-player-container"
export const XCOM_CONTROLS_CONTAINER_ATTRIBUTE = "data-read-frog-xcom-controls"
export const XCOM_PLAYER_CONTAINER_SELECTOR = `[${XCOM_PLAYER_CONTAINER_ATTRIBUTE}="true"]`
export const XCOM_CONTROLS_CONTAINER_SELECTOR = `[${XCOM_CONTROLS_CONTAINER_ATTRIBUTE}="true"]`
export const XCOM_STATUS_POLL_INTERVAL_MS = 2000
export const XCOM_PLAYER_MUTATION_DEBOUNCE_MS = 50
// x.com renders captions from a partial duplicate track labelled like this.
export const XCOM_RENDER_TRACK_LABEL = "clone"
// x.com labels the captions it generates like this; only uploaded ones count from 01:00:00.
export const XCOM_AUTO_GENERATED_TRACK_MARK = "(auto-generated)"

// Netflix specific
export const NETFLIX_WATCH_PATH_PATTERN = /^\/watch\/(\d+)/
export const NETFLIX_TTML_URL_PATTERN =
  /^https:\/\/[^/]+\.oca\.nflxvideo\.net\/\?([ovet]=[^=&]+&?){4}$/
export const NETFLIX_PLAYER_SELECTOR = "[data-uia='player']"
export const NETFLIX_CONTROLS_SELECTOR = "[data-uia='controls-standard']"
export const NETFLIX_CONTROLS_GROUP_SELECTOR =
  "div:has(> div > [data-uia='control-audio-subtitle'])"
export const NETFLIX_NATIVE_SUBTITLES_SELECTOR = ".player-timedtext"
export const NETFLIX_SUBTITLES_REQUEST_TYPE = "READ_FROG_NETFLIX_SUBTITLES"
export const NETFLIX_SUBTITLES_RESPONSE_TYPE = "READ_FROG_NETFLIX_SUBTITLES_DONE"
// The page script answers "state" and "restore" within this, inside POST_MESSAGE_TIMEOUT_MS.
export const NETFLIX_PAGE_WAIT_TIMEOUT_MS = 5000
// The page script answers "load" within this one deadline, which covers waiting for the player
// and then for its subtitle file.
export const NETFLIX_LOAD_TIMEOUT_MS = 10_000
// Outwaits the page's load deadline, with room for its last poll even in a throttled background
// tab, so a slow load reports how it ended instead of timing out.
export const NETFLIX_LOAD_POST_MESSAGE_TIMEOUT_MS = NETFLIX_LOAD_TIMEOUT_MS + 2000
export const NETFLIX_PAGE_POLL_INTERVAL_MS = 100
export const NETFLIX_WATCH_POLL_INTERVAL_MS = 1000
export const NETFLIX_TRANSLATE_BUTTON_ZOOM = 1.4

// Prime Video specific
// Outside these stores Prime Video plays on primevideo.com; in them, under `/gp/video`, after
// `/-/<lang>` when the store is shown in another language.
export const PRIME_VIDEO_AMAZON_HOSTS: readonly string[] = [
  "www.amazon.com",
  "www.amazon.co.uk",
  "www.amazon.de",
  "www.amazon.co.jp",
]
export const PRIME_VIDEO_MATCHES = [
  "*://www.primevideo.com/*",
  ...PRIME_VIDEO_AMAZON_HOSTS.flatMap((host) => [
    `*://${host}/gp/video/*`,
    `*://${host}/-/*/gp/video/*`,
  ]),
]
// Holds the video and, beside it, the controls layer, which takes clicks over the whole video;
// the overlay goes after both, so its menu stays above them.
export const PRIME_VIDEO_PLAYER_SELECTOR = "#dv-web-player"
export const PRIME_VIDEO_VIDEO_SELECTOR = `${PRIME_VIDEO_PLAYER_SELECTOR} video`
export const PRIME_VIDEO_FULLSCREEN_BUTTON_SELECTOR = "#atvwebplayersdk-fullscreen-toggle-button"
export const PRIME_VIDEO_SETTINGS_BUTTON_SELECTOR = "#atvwebplayersdk-settings-button"
// Prime takes its controls out of the page while they hide, this handle with them.
export const PRIME_VIDEO_PROGRESS_HANDLE_SELECTOR = ".atvwebplayersdk-progress-bar-handle"
export const PRIME_VIDEO_NATIVE_SUBTITLES_SELECTOR = ".atvwebplayersdk-captions-text"
export const PRIME_VIDEO_PLAYBACK_RESOURCES_URL_PATTERN =
  /^https:\/\/[^/]+\/playback\/prs\/GetVodPlaybackResources\?/
// The page script marks the player's video with the title it plays, which no url names.
export const PRIME_VIDEO_TITLE_ID_ATTRIBUTE = "data-read-frog-title-id"
export const PRIME_VIDEO_SUBTITLES_REQUEST_TYPE = "READ_FROG_PRIME_VIDEO_SUBTITLES"
export const PRIME_VIDEO_SUBTITLES_RESPONSE_TYPE = "READ_FROG_PRIME_VIDEO_SUBTITLES_DONE"
// A title's listed length and its video's may differ by this much and still be the same title.
export const PRIME_VIDEO_DURATION_TOLERANCE_MS = 1000

// edX specific
export const EDX_VIDEO_SELECTOR = ".video[data-metadata]"
export const EDX_HTML5_VIDEO_SELECTOR = ".video-player video"
export const EDX_ACTIVE_VIDEO_ATTRIBUTE = "data-read-frog-edx-video"
export const EDX_ACTIVE_VIDEO_SELECTOR = `[${EDX_ACTIVE_VIDEO_ATTRIBUTE}]`
export const EDX_PLAYER_SELECTOR = `${EDX_ACTIVE_VIDEO_SELECTOR} .video-wrapper`
export const EDX_CONTROLS_SELECTOR = ".video-controls"
export const EDX_CONTROLS_BAR_SELECTOR = `${EDX_ACTIVE_VIDEO_SELECTOR} .secondary-controls`
export const EDX_NATIVE_SUBTITLES_SELECTOR = `${EDX_ACTIVE_VIDEO_SELECTOR} .closed-captions`
export const EDX_ACTIVE_LANGUAGE_SELECTOR = ".langs-list .is-active[data-lang-code]"
export const EDX_LAST_LINE_DURATION_MS = 3000

// Coursera specific
export const COURSERA_PLAYER_SELECTOR = "[data-testid='playerContainer']"
export const COURSERA_ACTIVE_PLAYER_ATTRIBUTE = "data-read-frog-coursera-player"
export const COURSERA_ACTIVE_PLAYER_SELECTOR = `[${COURSERA_ACTIVE_PLAYER_ATTRIBUTE}]`
export const COURSERA_ACTIVE_VIDEO_SELECTOR = `${COURSERA_ACTIVE_PLAYER_SELECTOR} video`
// How long subtitles stay with a player that has lost its <video>: Coursera takes one out only to
// put in the next, so one gone for longer than two polls is gone for good.
export const COURSERA_VIDEO_SWAP_GRACE_MS = 2 * PLAYER_WATCH_POLL_INTERVAL_MS
// The player holds this attribute while its controls show; the bar itself only fades out.
export const COURSERA_CONTROLS_VISIBLE_ATTRIBUTE = "data-controls-visible"
export const COURSERA_CONTROL_BAR_SELECTOR = "[data-testid='video-control-bar']"
export const COURSERA_SETTINGS_BUTTON_SELECTOR = "[data-testid='videoSettingsMenuButton']"
export const COURSERA_SETTINGS_MENU_OPTION_SELECTOR =
  "[data-testid='settingsMenuPopup'] [role='menuitemradio']"

// Udemy specific
export const UDEMY_PLAYER_SELECTOR = "[data-purpose='shaka-video-player']"
export const UDEMY_CONTROLS_SELECTOR = "[data-purpose='video-controls']"
export const UDEMY_CONTROL_BAR_SELECTOR = "[data-purpose='video-control-bar']"
export const UDEMY_CAPTIONS_BUTTON_SELECTOR = "[data-purpose='captions-dropdown-button']"
// The control bar's own `…user-inactive--<hash>` state class, matched on the bar's parent only:
// other elements always carry a `…hide-when-user-inactive--<hash>` class.
export const UDEMY_INACTIVE_CONTROLS_SELECTOR = `[class*='--user-inactive--']:has(> ${UDEMY_CONTROLS_SELECTOR})`
export const UDEMY_NATIVE_SUBTITLES_SELECTOR = "[id$='-captions-display-container']"

// Bilibili specific
// The recommendations play muted previews in bpx players of their own; a selector the whole page
// is searched with leaves those out, or it can find a preview before the video being watched.
const OUTSIDE_BILIBILI_PREVIEWS = ":not(.v-recommend-inline-player *)"
export const BILIBILI_PLAYER_SELECTOR = `.bpx-player-container${OUTSIDE_BILIBILI_PREVIEWS}`
// The video and its controls, without the danmaku bar the player container also holds below them.
export const BILIBILI_VIDEO_AREA_SELECTOR = `.bpx-player-video-area${OUTSIDE_BILIBILI_PREVIEWS}`
export const BILIBILI_CONTROLS_SELECTOR = ".bpx-player-control-wrap"
export const BILIBILI_CONTROLS_BAR_SELECTOR = `.bpx-player-control-bottom-right${OUTSIDE_BILIBILI_PREVIEWS}`
// The player's own buttons, which sit at the top of a taller controls row.
export const BILIBILI_CONTROL_BUTTON_HEIGHT = 22
export const BILIBILI_NATIVE_SUBTITLES_SELECTOR = `.bpx-player-subtitle-wrap${OUTSIDE_BILIBILI_PREVIEWS}`
// The player's own signed request; an unsigned one answers with another video's subtitles.
export const BILIBILI_PLAYER_INFO_URL_PATTERN =
  /^(?:https:)?\/\/api\.bilibili\.com\/x\/player\/wbi\/v2\?/
export const BILIBILI_SUBTITLES_REQUEST_TYPE = "READ_FROG_BILIBILI_SUBTITLES"
export const BILIBILI_SUBTITLES_RESPONSE_TYPE = "READ_FROG_BILIBILI_SUBTITLES_DONE"
export const BILIBILI_PLAYING_PART_REQUEST_TYPE = "READ_FROG_BILIBILI_PLAYING_PART"
export const BILIBILI_PLAYING_PART_RESPONSE_TYPE = "READ_FROG_BILIBILI_PLAYING_PART_DONE"
// The page script waits this long for the player to reach the part and report its subtitle list.
export const BILIBILI_PAGE_WAIT_TIMEOUT_MS = 5000
// A page script injected after the player asked repeats the player's request once, within this.
export const BILIBILI_PLAYER_INFO_REFETCH_TIMEOUT_MS = 3000
// Room for the page script's answer to arrive in a throttled background tab.
const BILIBILI_THROTTLED_TAB_MARGIN_MS = 2000
// Outwaits the page's wait and its one repeated request.
export const BILIBILI_POST_MESSAGE_TIMEOUT_MS =
  BILIBILI_PAGE_WAIT_TIMEOUT_MS +
  BILIBILI_PLAYER_INFO_REFETCH_TIMEOUT_MS +
  BILIBILI_THROTTLED_TAB_MARGIN_MS
// Outwaits the page's wait for the player to reach the part.
export const BILIBILI_PLAYING_PART_TIMEOUT_MS =
  BILIBILI_PAGE_WAIT_TIMEOUT_MS + BILIBILI_THROTTLED_TAB_MARGIN_MS
export const BILIBILI_PAGE_POLL_INTERVAL_MS = 100

// YouTube player wait constants
export const MAX_PLAYER_WAIT_ATTEMPTS = 50
export const PLAYER_WAIT_INTERVAL_MS = 100
// AdGuard's YouTube rules make a cold load fetch the player response again, which can take
// well over the wait above; a player already on the video gets this much longer.
export const MAX_PLAYER_RESPONSE_WAIT_ATTEMPTS = 300
export const MAX_STATE_WAIT_ATTEMPTS = 20
export const STATE_WAIT_INTERVAL_MS = 300
export const MAX_FETCH_RETRIES = 5
export const FETCH_RETRY_DELAY_MS = 1000
export const MAX_POT_WAIT_ATTEMPTS = 30
export const POT_WAIT_INTERVAL_MS = 200
export const MAX_SELECTED_TRACK_WAIT_ATTEMPTS = 8
export const SELECTED_TRACK_WAIT_INTERVAL_MS = 100

// Video summary constants
export const VIDEO_SUMMARY_TRANSCRIPT_CHAR_BUDGET = 24_000

// Subtitle style constants
export const MIN_FONT_SCALE = 30
export const MAX_FONT_SCALE = 150
export const DEFAULT_FONT_SCALE = 100
export const MIN_FONT_WEIGHT = 300
export const MAX_FONT_WEIGHT = 700
export const DEFAULT_FONT_WEIGHT = 400
export const MIN_BACKGROUND_OPACITY = 0
export const MAX_BACKGROUND_OPACITY = 100
export const DEFAULT_BACKGROUND_OPACITY = 75
export const DEFAULT_FONT_FAMILY = "system" as const
export const DEFAULT_SUBTITLE_COLOR = "#FFFFFF"
export const DEFAULT_DISPLAY_MODE = "bilingual" as const
// The original on top, where people select a word or click one to look it up. Installs from
// before this default kept "above": no migration moves them.
export const DEFAULT_TRANSLATION_POSITION = "below" as const
export const DEFAULT_CONTROLS_HEIGHT = 60
export const MAX_CONTROLS_HEIGHT_RATIO = 0.25
export const DEFAULT_SUBTITLE_POSITION = { percent: 10, anchor: "bottom" } as const
// Mnemonic for "captions", and it echoes YouTube's own `C` key without taking it over.
export const DEFAULT_SUBTITLES_TOGGLE_SHORTCUT_KEY = "Alt+C"
// Subtitle controls sit on top of arbitrary host pages, so keep their theme fixed for readability.
export const SUBTITLES_THEME = "dark" as const

// Sidebar layout constants
export const SUBTITLES_SIDEBAR_VIEWPORT_MARGIN = 16
export const SUBTITLES_SIDEBAR_WIDTH = 400

// Font family mapping
export const SUBTITLE_FONT_FAMILIES = {
  system: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  roboto: "Roboto, sans-serif",
  "noto-sans": '"Noto Sans", "Noto Sans SC", "Noto Sans JP", "Noto Sans KR", sans-serif',
  "noto-serif": '"Noto Serif", "Noto Serif SC", "Noto Serif JP", "Noto Serif KR", serif',
}

// Custom CSS
// The three class hooks above (view, box, and the two line classes) are what custom CSS targets.
// Presets are appended into the editor as plain text, so each one is a self-contained block that
// only touches properties none of the sliders own — that way stacking two of them never conflicts
// with a font size or colour the user already picked.
export const SUBTITLE_CSS_PRESET_IDS = [
  "blurTranslation",
  "dashedTranslation",
  "dimOriginal",
] as const
export type SubtitleCssPresetId = (typeof SUBTITLE_CSS_PRESET_IDS)[number]

export const SUBTITLE_CSS_PRESETS: Record<SubtitleCssPresetId, string> = {
  // Hover the line itself rather than the box: the outer view is pointer-events: none, and the
  // box is wider than the text, so revealing on the text is both simpler and more deliberate.
  blurTranslation: `.subtitles-translation {
  filter: blur(6px);
  transition: filter 0.15s ease;
}

.subtitles-translation:hover {
  filter: none;
}`,
  dashedTranslation: `.subtitles-translation {
  text-decoration: underline dashed;
  text-decoration-thickness: 1px;
  text-underline-offset: 0.25em;
}`,
  dimOriginal: `.subtitles-main {
  opacity: 0.6;
}`,
}

// Subtitles source
export const SUBTITLES_SOURCE = { NATIVE: "native", AI: "ai" } as const
export type SubtitlesSource = (typeof SUBTITLES_SOURCE)[keyof typeof SUBTITLES_SOURCE]

// Brand names, so they stay the same in every UI language.
export const SUBTITLES_PLATFORM_NAMES = {
  youtube: "YouTube",
  xcom: "X",
  netflix: "Netflix",
  bilibili: "Bilibili",
  udemy: "Udemy",
  edx: "edX",
  primevideo: "Prime Video",
  coursera: "Coursera",
} as const satisfies Record<SubtitlesPlatform, string>
