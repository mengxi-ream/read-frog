import { browser } from "#imports"
import { createLogger } from "@/utils/logging/logger"
import { MANGA_CANVAS_MATCHES } from "@/utils/manga/canvas-sites"
import { watchMangaAccess } from "./access"

const log = createLogger("background/manga/canvas-recorder")

const SCRIPT_ID = "read-frog-manga-canvas"
const SCRIPT_FILE = "/content-scripts/manga-canvas.js"

let pending: Promise<void> = Promise.resolve()

/**
 * The recorder in the tabs already open on those sites, where a script registered now doesn't
 * run: what their readers draw from here on can be translated without a reload.
 */
async function recordOpenTabs() {
  const tabs = await browser.tabs.query({ url: MANGA_CANVAS_MATCHES })
  for (const { id: tabId } of tabs) {
    if (tabId === undefined) continue
    void browser.scripting
      .executeScript({ target: { tabId }, files: [SCRIPT_FILE], world: "MAIN" })
      // A page the browser doesn't let scripts into, or a tab it put to sleep.
      .catch(() => {})
  }
}

/**
 * The page-world recorder of canvas readers (entrypoints/manga-canvas.content.ts) goes on the
 * canvas manga sites where the server lets the account use manga translation, and off them
 * otherwise: it wraps the page's canvas drawing, which no one it is of no use to should carry.
 */
async function apply(on: boolean) {
  const scripting = browser.scripting
  if (typeof scripting?.registerContentScripts !== "function") return
  const registered = await scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] })
  const current = registered[0]
  if (!on) {
    if (current) await scripting.unregisterContentScripts({ ids: [SCRIPT_ID] })
    return
  }
  const sameMatches =
    current?.matches?.length === MANGA_CANVAS_MATCHES.length &&
    current.matches.every((pattern, index) => pattern === MANGA_CANVAS_MATCHES[index])
  if (current && sameMatches) return
  if (current) await scripting.unregisterContentScripts({ ids: [SCRIPT_ID] })
  await scripting.registerContentScripts([
    {
      id: SCRIPT_ID,
      js: [SCRIPT_FILE],
      matches: MANGA_CANVAS_MATCHES,
      runAt: "document_start",
      world: "MAIN",
      allFrames: false,
      persistAcrossSessions: true,
    },
  ])
  await recordOpenTabs()
}

export function setupMangaCanvasRecorder() {
  watchMangaAccess((allowed) => {
    pending = pending
      .then(() => apply(allowed))
      .catch((error: unknown) => {
        log.warn("Could not change the manga canvas recorder", { error })
      })
  })
}
