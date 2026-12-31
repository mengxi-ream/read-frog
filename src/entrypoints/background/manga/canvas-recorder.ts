import type { Config } from "@/types/config/config"
import { browser, storage } from "#imports"
import { getLocalConfig } from "@/utils/config/storage"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { isFeatureOn } from "@/utils/features"
import { createLogger } from "@/utils/logging/logger"
import { watchMangaAccess } from "@/utils/manga/access"
import { MANGA_CANVAS_MATCHES } from "@/utils/manga/canvas-sites"

const log = createLogger("background/manga/canvas-recorder")

const SCRIPT_ID = "read-frog-manga-canvas"
const SCRIPT_FILE = "/content-scripts/manga-canvas.js"

let pending: Promise<void> = Promise.resolve()

async function putInto(tabId: number) {
  await browser.scripting
    .executeScript({ target: { tabId }, files: [SCRIPT_FILE], world: "MAIN" })
    // A page the browser doesn't let scripts into, or a tab it put to sleep.
    .catch(() => {})
}

async function openTabs(): Promise<number[]> {
  const tabs = await browser.tabs.query({ url: MANGA_CANVAS_MATCHES })
  return tabs.flatMap(({ id }) => (id === undefined ? [] : [id]))
}

/**
 * The recorder in the tabs already open on those sites, where a script registered now doesn't
 * run: what their readers draw from here on can be translated without a reload.
 */
async function recordOpenTabs() {
  for (const tabId of await openTabs()) void putInto(tabId)
}

/**
 * The same for the page a tab shows, which asks because it has no recorder: going back, the
 * browser may bring a page as it was before the recorder came, and that one was in no tab then.
 */
export async function recordTab(tabId: number | undefined) {
  if (tabId !== undefined && (await openTabs()).includes(tabId)) await putInto(tabId)
}

/**
 * The page-world recorder of canvas readers (entrypoints/manga-canvas.content.ts) goes on the
 * canvas manga sites where the server lets the account use manga translation and simple mode has
 * it on, and off them otherwise: it wraps the page's canvas drawing, which no one it is of no use
 * to should carry.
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
  let allowed: boolean | undefined
  let switchedOn: boolean | undefined
  const update = () => {
    // Not known yet as the background starts, and the recorder may be there from before.
    if (allowed === undefined || switchedOn === undefined) return
    const on = allowed && switchedOn
    pending = pending
      .then(() => apply(on))
      .catch((error: unknown) => {
        log.warn("Could not change the manga canvas recorder", { error })
      })
  }
  const hearConfig = (config: Config | null) => {
    const next = isFeatureOn(config ?? DEFAULT_CONFIG, "manga")
    if (next === switchedOn) return
    switchedOn = next
    update()
  }
  watchMangaAccess((next) => {
    allowed = next
    update()
  })
  storage.watch<Config>(`local:${CONFIG_STORAGE_KEY}`, hearConfig)
  void getLocalConfig().then((config) => {
    // One that changed meanwhile has been heard of already.
    if (switchedOn === undefined) hearConfig(config)
  })
}
