import type { SiteIntroAction } from "@/types/analytics"
import type { SiteIntroId } from "@/utils/site-intro/registry"
import { z } from "zod"
import { storage } from "#imports"
import { SITE_INTRO_ACTIONS } from "@/types/analytics"
import { onMessage } from "@/utils/message"
import { isSiteIntroId } from "@/utils/site-intro/registry"
import { captureSiteIntroEventInBackground } from "./analytics"

/** How many times one feature is introduced: once more if the first card was left unopened. */
export const SITE_INTRO_MAX_SHOWS = 2

/** The least time between two cards, whatever feature each introduces. */
export const SITE_INTRO_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Local storage, kept whatever the analytics switch says: analytics are off by default in
 * Firefox, and the rules must hold there too.
 */
const STATE_STORAGE_KEY = "local:siteIntros"

const introRecordSchema = z.object({
  shown: z.number().int().nonnegative(),
  /** Its button was clicked: the feature is no longer news. */
  opened: z.boolean(),
})

const stateSchema = z.object({
  /** When the last card of any intro showed, in ms; 0 before the first. */
  lastShownAt: z.number(),
  // Keyed by intro id. A string record rather than an enum one, so an intro this version
  // doesn't know (stored by a newer one) can't make the whole record unreadable.
  intros: z.record(z.string(), introRecordSchema),
})

type IntroRecord = z.infer<typeof introRecordSchema>
type SiteIntroState = z.infer<typeof stateSchema>

const EMPTY_STATE: SiteIntroState = { lastShownAt: 0, intros: {} }
const UNSEEN: IntroRecord = { shown: 0, opened: false }

async function readState(): Promise<SiteIntroState> {
  const parsed = stateSchema.safeParse(await storage.getItem(STATE_STORAGE_KEY))
  return parsed.success ? parsed.data : EMPTY_STATE
}

function getRecord(state: SiteIntroState, id: SiteIntroId): IntroRecord {
  return state.intros[id] ?? UNSEEN
}

let pendingChange: Promise<unknown> = Promise.resolve()

/**
 * Reads and changes run one at a time, so two tabs that settle together don't both get a
 * card, and a click recorded while a claim runs is not written over.
 */
function serially<T>(task: () => Promise<T>): Promise<T> {
  const run = pendingChange.then(task)
  pendingChange = run.catch(() => undefined)
  return run
}

/** Whether `id` may be introduced at `now`. */
export function canShowSiteIntro(state: SiteIntroState, id: SiteIntroId, now: number): boolean {
  const record = getRecord(state, id)
  if (record.opened || record.shown >= SITE_INTRO_MAX_SHOWS) {
    return false
  }
  // A clock set back makes the time since negative: that doesn't count as recent.
  const sinceLast = now - state.lastShownAt
  return state.lastShownAt === 0 || sinceLast < 0 || sinceLast >= SITE_INTRO_COOLDOWN_MS
}

/**
 * Takes the next showing of `id` if the rules allow one at `now`: which showing it is, 1 or
 * 2, or 0 when the card must not show. The showing counts from here, whatever then happens
 * to the card.
 */
export function claimSiteIntro(id: SiteIntroId, now = Date.now()): Promise<number> {
  return serially(async () => {
    const state = await readState()
    if (!canShowSiteIntro(state, id, now)) {
      return 0
    }
    const record = getRecord(state, id)
    const shown = record.shown + 1
    await storage.setItem<SiteIntroState>(STATE_STORAGE_KEY, {
      lastShownAt: now,
      intros: { ...state.intros, [id]: { ...record, shown } },
    })
    return shown
  })
}

/**
 * Records what someone did with `id`'s card, and answers how many times it has shown. Only
 * its button changes the record: the feature is no longer news. A card closed, or put
 * away with "Hide tips", may still show a second time; the switch "Hide tips" leads
 * to is what stops every card.
 */
export function recordSiteIntroAction(id: SiteIntroId, action: SiteIntroAction): Promise<number> {
  return serially(async () => {
    const state = await readState()
    const record = getRecord(state, id)
    if (action === "open" && !record.opened) {
      await storage.setItem<SiteIntroState>(STATE_STORAGE_KEY, {
        ...state,
        intros: { ...state.intros, [id]: { ...record, opened: true } },
      })
    }
    return record.shown
  })
}

function isSiteIntroAction(value: unknown): value is SiteIntroAction {
  return typeof value === "string" && (SITE_INTRO_ACTIONS as readonly string[]).includes(value)
}

export function setupSiteIntroHandlers(): void {
  onMessage("claimSiteIntro", async ({ data, sender }) => {
    // A content script of another version may name an intro this one doesn't have.
    if (!isSiteIntroId(data.introId)) {
      return false
    }
    const showCount = await claimSiteIntro(data.introId)
    if (showCount === 0) {
      return false
    }
    void captureSiteIntroEventInBackground(
      { event: "site_intro_shown", properties: { intro_id: data.introId, show_count: showCount } },
      sender.tab,
    )
    return true
  })

  onMessage("markSiteIntroOpened", async ({ data }) => {
    if (isSiteIntroId(data.introId)) await recordSiteIntroAction(data.introId, "open")
  })

  onMessage("reportSiteIntroAction", async ({ data, sender }) => {
    const { introId, action } = data
    if (!isSiteIntroId(introId) || !isSiteIntroAction(action)) {
      return
    }
    const showCount = await recordSiteIntroAction(introId, action)
    const properties = { intro_id: introId, show_count: showCount }
    await captureSiteIntroEventInBackground(
      action === "open"
        ? { event: "site_intro_clicked", properties }
        : { event: "site_intro_dismissed", properties: { ...properties, method: action } },
      sender.tab,
    )
  })
}
