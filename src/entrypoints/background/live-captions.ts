import type {
  LiveCaptionsEndReason,
  LiveCaptionsNotice,
  LiveCaptionsStartError,
  LiveCaptionsStartResponse,
  LiveCaptionsState,
} from "@/utils/live-captions/protocol"
import { browser, storage } from "#imports"
import { getLiveCaptionsLanguage, watchLiveCaptionsLanguage } from "@/utils/live-captions/language"
import { onLiveCaptionsMessage, sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { HAS_LIVE_CAPTIONS } from "@/utils/live-captions/support"
import { createLogger } from "@/utils/logging/logger"
import { ensureOffscreenDocument } from "./offscreen-document"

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

const topFrame = (tabId: number) => ({ tabId, frameId: 0 })

function readState(): Promise<LiveCaptionsState | null> {
  // No offscreen document, no session.
  return sendLiveCaptionsMessage("liveCaptionsOffscreenState").catch(() => null)
}

function stopSession(reason: LiveCaptionsEndReason) {
  return sendLiveCaptionsMessage("liveCaptionsOffscreenStop", { reason }).catch(() => {})
}

function notify(tabId: number, notice: LiveCaptionsNotice) {
  return sendLiveCaptionsMessage("liveCaptionsNotice", { notice }, topFrame(tabId)).catch(() => {})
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

async function startSession(
  tabId: number,
  refusal: LiveCaptionsStartError,
): Promise<LiveCaptionsStartResponse> {
  try {
    if (!(await canShowCaptions(tabId))) return { ok: false, error: "page_unreachable" }
    const running = await readState()
    // Chrome hands out no second stream for a tab it is already capturing.
    if (running?.tabId === tabId) await stopSession("replaced")

    let streamId: string
    try {
      streamId = await browser.tabCapture.getMediaStreamId({ targetTabId: tabId })
    } catch (error) {
      log.warn("tab capture refused", { error })
      return { ok: false, error: refusal }
    }

    if (running && running.tabId !== tabId) {
      await stopSession("replaced")
      if (running.phase !== "stopping") void notify(running.tabId, "replaced")
    }
    await ensureOffscreenDocument()
    await pendingNotice.removeValue()
    await capturedTab.setValue(tabId)
    return await sendLiveCaptionsMessage("liveCaptionsOffscreenStart", {
      tabId,
      language: await getLiveCaptionsLanguage(),
      streamId,
    })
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
    const running = await readState()
    if (running?.tabId === tabId && running.phase !== "stopping") {
      await stopSession("stopped")
      return
    }
    const result = await startSession(tabId, "not_granted")
    if (!result.ok) await notify(tabId, result.error)
  })
}

async function stopOnNavigation(tabId: number) {
  if ((await capturedTab.getValue()) !== tabId) return
  const running = await readState()
  if (running?.tabId !== tabId || running.phase === "stopping") return
  await pendingNotice.setValue({ tabId, notice: "navigated" })
  await stopSession("navigated")
}

/** Minutes must not run for captions nobody sees. */
async function stopUnseen(tabId: number) {
  const running = await readState()
  if (running?.tabId === tabId && running.phase !== "stopping") {
    await stopSession("page_unreachable")
  }
}

async function takeNotice(tabId: number | undefined): Promise<LiveCaptionsNotice | null> {
  const pending = await pendingNotice.getValue()
  if (!pending || pending.tabId !== tabId) return null
  await pendingNotice.removeValue()
  return pending.notice
}

export function setupLiveCaptions() {
  onLiveCaptionsMessage("liveCaptionsState", readState)
  if (!HAS_LIVE_CAPTIONS) return

  onLiveCaptionsMessage("liveCaptionsStart", ({ data }) =>
    // The popup it comes from was opened with the icon, so being told to click that is no help.
    inTurn(() => startSession(data.tabId, "failed")),
  )
  onLiveCaptionsMessage("liveCaptionsStop", () => inTurn(() => stopSession("stopped")))

  onLiveCaptionsMessage("liveCaptionsRelay", ({ data: { tabId, event } }) => {
    void sendLiveCaptionsMessage("liveCaptionsEvent", event, topFrame(tabId)).catch(() => {
      if (event.kind === "listening") void inTurn(() => stopUnseen(tabId))
    })
    if (event.kind !== "ended" || UNANNOUNCED_ENDS.includes(event.reason)) return
    void notify(tabId, event.reason)
  })

  // The capture outlives the page, but the captions in it do not: stop, and offer to start again.
  browser.webNavigation.onCommitted.addListener(({ tabId, frameId }) => {
    if (frameId === 0) void inTurn(() => stopOnNavigation(tabId))
  })
  // In turn, so the new page's question waits for the stop that its own loading caused.
  onLiveCaptionsMessage("liveCaptionsTakeNotice", ({ sender }) =>
    inTurn(() => takeNotice(sender.tab?.id)),
  )

  watchLiveCaptionsLanguage((language) => {
    void sendLiveCaptionsMessage("liveCaptionsOffscreenLanguage", { language }).catch(() => {})
  })

  browser.commands?.onCommand.addListener((command, tab) => {
    if (command === LIVE_CAPTIONS_COMMAND && tab?.id !== undefined) void toggleLiveCaptions(tab.id)
  })
}
