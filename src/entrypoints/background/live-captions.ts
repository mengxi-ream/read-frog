import type {
  LiveCaptionsEvent,
  LiveCaptionsNotice,
  LiveCaptionsStart,
  LiveCaptionsStartError,
  LiveCaptionsStartResponse,
} from "@/utils/live-captions/protocol"
import { browser, storage } from "#imports"
import { readApiSessionCookies } from "@/utils/auth/api-session"
import { getLocalConfig } from "@/utils/config/storage"
import { onLiveCaptionsMessage, sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { HAS_LIVE_CAPTIONS_MICROPHONE, isMicrophoneWanted } from "@/utils/live-captions/microphone"
import { HAS_LIVE_CAPTIONS } from "@/utils/live-captions/support"
import { getServerTranslationTarget } from "@/utils/live-captions/translation-target"
import { createLogger } from "@/utils/logging/logger"
import { createOffscreenBackend } from "./live-captions-offscreen"
import { createPlayersBackend } from "./live-captions-players"

const log = createLogger("background/live-captions")

export const LIVE_CAPTIONS_COMMAND = "toggle-live-captions"

/**
 * Ends the page is not told of as they come: the reader asked for them, the tab is gone, or, for
 * the last two, `startSession` and the next page's `liveCaptionsTakeNotice` tell of them.
 */
const UNANNOUNCED_ENDS: readonly LiveCaptionsNotice[] = [
  "stopped",
  "audio_ended",
  "replaced",
  "navigated",
]

// The tab last captured, still or no longer. Session storage, not a variable: the worker may be
// asleep when that tab goes to another page.
const capturedTab = storage.defineItem<number | null>("session:liveCaptionsTab", { fallback: null })
const pendingNotice = storage.defineItem<{ tabId: number; notice: LiveCaptionsNotice } | null>(
  "session:liveCaptionsPendingNotice",
  { fallback: null },
)

/** What the popup says of a tab whose captions stopped while it was closed. */
const lastNotice = storage.defineItem<{ tabId: number; notice: LiveCaptionsNotice } | null>(
  "session:liveCaptionsLastNotice",
  { fallback: null },
)

const topFrame = (tabId: number) => ({ tabId, frameId: 0 })

const backend =
  import.meta.env.BROWSER === "firefox" ? createPlayersBackend(relay) : createOffscreenBackend()

function notify(tabId: number, notice: LiveCaptionsNotice) {
  return sendLiveCaptionsMessage("liveCaptionsNotice", { notice }, topFrame(tabId)).catch(() => {})
}

/** Passes an event to the captioned tab, whose top page alone shows captions. */
function relay(tabId: number, event: LiveCaptionsEvent) {
  void sendLiveCaptionsMessage("liveCaptionsEvent", event, topFrame(tabId)).catch(() => {
    if (event.kind === "listening") void inTurn(() => stopUnseen(tabId))
  })
  if (event.kind !== "ended" || UNANNOUNCED_ENDS.includes(event.reason)) return
  void lastNotice.setValue({ tabId, notice: event.reason })
  void notify(tabId, event.reason)
}

/**
 * Whether the page can show captions. Nothing answers where Read Frog is turned off for the site,
 * on the browser's own pages, or in a tab open since before the extension was installed.
 */
function canShowCaptions(tabId: number) {
  return sendLiveCaptionsMessage("liveCaptionsCanShow", undefined, topFrame(tabId))
    .then((answer) => answer)
    .catch(() => false)
}

async function readStart(): Promise<LiveCaptionsStart> {
  const [cookies, config, isWanted] = await Promise.all([
    readApiSessionCookies(),
    getLocalConfig(),
    isMicrophoneWanted.getValue(),
  ])
  const translateTo = config ? getServerTranslationTarget(config.language.targetCode) : undefined
  return {
    sessionTokens: (cookies ?? []).map((cookie) => cookie.value),
    ...(translateTo && { translateTo }),
    ...(translateTo && HAS_LIVE_CAPTIONS_MICROPHONE && isWanted && { microphone: true }),
  }
}

/** Only for a tab that plays: most of the time the popup is opened for something else. */
async function warm(tabId: number) {
  try {
    const { audible } = await browser.tabs.get(tabId)
    if (!audible || (await backend.state()) || !(await canShowCaptions(tabId))) return
    const start = await readStart()
    if (start.sessionTokens.length > 0) await backend.warm(start)
  } catch (error) {
    log.warn("could not connect ahead of a start", { error })
  }
}

async function startSession(
  tabId: number,
  refusal: LiveCaptionsStartError,
): Promise<LiveCaptionsStartResponse> {
  try {
    if (!(await canShowCaptions(tabId))) return { ok: false, error: "page_unreachable" }
    const running = await backend.state()
    // Chrome hands out no second stream for a tab it is already capturing.
    if (running?.tabId === tabId) await backend.stop("replaced")

    const capture = await backend.prepare(tabId)
    if (!capture.ok) {
      return capture.error === "not_granted" ? { ok: false, error: refusal } : capture
    }

    if (running && running.tabId !== tabId) {
      await backend.stop("replaced")
      if (running.phase !== "stopping") void notify(running.tabId, "replaced")
    }
    await Promise.all([pendingNotice.removeValue(), lastNotice.removeValue()])
    await capturedTab.setValue(tabId)
    return await capture.start(await readStart())
  } catch (error) {
    log.error("live captions failed to start", { error })
    return { ok: false, error: "failed" }
  }
}

// One at a time, in the order asked: two starts can't both find nothing running, and a stop or a
// page change that comes during a start is not lost.
let lastTurn: Promise<unknown> = Promise.resolve()
function inTurn<T>(action: () => Promise<T>): Promise<T> {
  const turn = lastTurn.then(action)
  lastTurn = turn.catch(() => {})
  return turn
}

/** Starts or stops on a key or a menu item, which have no place of their own for an error. */
export function toggleLiveCaptions(tabId: number) {
  return inTurn(async () => {
    const running = await backend.state()
    if (running?.tabId === tabId && running.phase !== "stopping") {
      await backend.stop("stopped")
      return
    }
    await restart(tabId)
  })
}

/** The page asks, which has no answer to wait for: a refusal is a notice, like any other end. */
async function restart(tabId: number) {
  const result = await startSession(tabId, "not_granted")
  if (!result.ok) await notify(tabId, result.error)
}

async function stopOnNavigation(tabId: number) {
  if ((await lastNotice.getValue())?.tabId === tabId) await lastNotice.removeValue()
  if ((await capturedTab.getValue()) !== tabId) return
  const running = await backend.state()
  if (running?.tabId !== tabId || running.phase === "stopping") return
  await pendingNotice.setValue({ tabId, notice: "navigated" })
  await backend.stop("navigated")
}

/** Minutes must not run for captions nobody sees. */
async function stopUnseen(tabId: number) {
  const running = await backend.state()
  if (running?.tabId === tabId && running.phase !== "stopping") {
    await backend.stop("page_unreachable")
  }
}

async function takeNotice(tabId: number | undefined): Promise<LiveCaptionsNotice | null> {
  const pending = await pendingNotice.getValue()
  if (!pending || pending.tabId !== tabId) return null
  await pendingNotice.removeValue()
  return pending.notice
}

export function setupLiveCaptions() {
  onLiveCaptionsMessage("liveCaptionsState", () => backend.state())
  if (!HAS_LIVE_CAPTIONS) return

  onLiveCaptionsMessage("liveCaptionsStart", ({ data }) =>
    // The popup it comes from was opened with the icon, so being told to click that is no help.
    inTurn(() => startSession(data.tabId, "failed")),
  )
  // In turn, so that it never connects beside a start that came first.
  onLiveCaptionsMessage("liveCaptionsWarm", ({ data }) => inTurn(() => warm(data.tabId)))
  onLiveCaptionsMessage("liveCaptionsStop", () => inTurn(() => backend.stop("stopped")))
  onLiveCaptionsMessage("liveCaptionsMuteMicrophone", ({ data }) =>
    backend.muteMicrophone(data.isMuted),
  )

  onLiveCaptionsMessage("liveCaptionsRestart", ({ sender }) => {
    const tabId = sender.tab?.id
    if (tabId !== undefined) void inTurn(() => restart(tabId))
  })
  onLiveCaptionsMessage("liveCaptionsLastNotice", async ({ data }) => {
    const last = await lastNotice.getValue()
    return last?.tabId === data.tabId ? last.notice : null
  })

  onLiveCaptionsMessage("liveCaptionsRelay", ({ data }) => relay(data.tabId, data.event))

  // The capture outlives the page, but the captions in it do not: stop, and offer to start again.
  browser.webNavigation.onCommitted.addListener(({ tabId, frameId }) => {
    if (frameId === 0) void inTurn(() => stopOnNavigation(tabId))
  })
  // In turn, so the new page's question waits for the stop that its own loading caused.
  onLiveCaptionsMessage("liveCaptionsTakeNotice", ({ sender }) =>
    inTurn(() => takeNotice(sender.tab?.id)),
  )

  browser.commands?.onCommand.addListener((command, tab) => {
    if (command === LIVE_CAPTIONS_COMMAND && tab?.id !== undefined) void toggleLiveCaptions(tab.id)
  })
}
