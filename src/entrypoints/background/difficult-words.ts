import type {
  VocabEvent,
  VocabJudgeInput,
  VocabJudgeOutput,
  VocabLang,
  VocabLangVersion,
  VocabSeen,
} from "@read-frog/api-contract"
import type {
  DifficultWordSeen,
  DifficultWordsAccess,
  DifficultWordsFailure,
  DifficultWordsThresholdChange,
} from "@/utils/difficult-words/types"
import { ORPCError } from "@orpc/client"
import {
  VOCAB_JUDGE_MAX_EVENTS,
  VOCAB_JUDGE_MAX_LANGS,
  VOCAB_SEEN_MAX_WORDS,
} from "@read-frog/api-contract"
import { GATED_FEATURES } from "@read-frog/definitions"
import { browser, storage } from "#imports"
import { mayBeSignedIn, readApiSession } from "@/utils/auth/api-session"
import { createLogger } from "@/utils/logging/logger"
import { onMessage, sendMessage } from "@/utils/message"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { getPageTranslationOriginScope } from "@/utils/url"

// The server side of difficult words, for every tab: whether the account may
// use them, and the queue of what the reader did with marked words.
//
// The queue is kept in memory and in local storage, so a record made just
// before a tab closes, the browser quits or the service worker is torn down
// still reaches the server. Each record has its own id: one sent twice is
// stored once, so a request that may or may not have arrived is sent again.
//
// The marked words the reader saw go with the records, but only once: the
// server counts them and keeps nothing to tell a second sending by, so a
// request that fails is not sent again with them. Each lemma is counted once
// a UTC day, over every page and tab, as the records of what the reader did
// with it are; a record of a word seen that day says the version it was seen
// under, so the server counts both in the same bin.
//
// The answers say the latest version of the reader's threshold in each
// language they touched. A newer one goes to every tab, for the pages to
// judge again what it makes stale.
//
// The reader's answers to spot-checks, the words a page asks them about, are
// records like the rest, and go the same way.
//
// Marking stays on in a tab, as page translation does: each page the tab
// loads on the site it was switched on for starts marking again, until the
// reader switches it off or the tab leaves the site.
//
// And the background passes on what the page's marking, in the top frame, and
// the book sections of the readfrog.app ebook reader, frames of the page that
// mark their own words, say to each other: content scripts in two frames of a
// tab cannot message each other directly.

const log = createLogger("background/difficult-words")

const OUTBOX_KEY = "local:difficultWordsOutbox" as const
const SEEN_TODAY_KEY = "session:difficultWordsSeenToday" as const
const ACCESS_CACHE_KEY = "session:difficultWordsAccess" as const
/** The session the state here was kept for: a digest of its cookies, never their values. */
const ACCOUNT_KEY = "local:difficultWordsAccount" as const
/** Every page the content runtime runs in, local files included. */
const PAGE_URLS = ["http://*/*", "https://*/*", "file:///*"]
const TAB_MARKING_KEY_PREFIX = "session:difficultWordsMarking" as const

/**
 * Every page with the floating button asks, and so does the popup each time it
 * opens, so the verdict is kept a while: a change of account clears it, the
 * settings page asks afresh, and the judge's own refusal replaces it.
 */
const ACCESS_TTL_MS = 60 * 60_000
/** A card closing records its word and judges the paragraphs on screen right after: one request for both. */
const FLUSH_DELAY_MS = 300
/** After these, the records wait for the next request the pages make. */
const RETRY_DELAYS_MS = [2_000, 10_000, 60_000]
/** Seen words wait this long for a request a page makes, then go on their own. */
const SEEN_FLUSH_DELAY_MS = 5_000

export function toDifficultWordsFailure(error: unknown): DifficultWordsFailure {
  if (!(error instanceof ORPCError)) {
    // fetch itself threw: there is no connection.
    return { kind: "offline" }
  }
  const resetAt =
    typeof error.data === "object" &&
    error.data !== null &&
    typeof (error.data as { resetAt?: unknown }).resetAt === "string"
      ? (error.data as { resetAt: string }).resetAt
      : null
  switch (error.code) {
    case "UNAUTHORIZED":
      return { kind: "signedOut" }
    case "VOCAB_BETA_RESTRICTED":
      return { kind: "restricted" }
    case "VOCAB_DAILY_LIMIT_REACHED":
      return { kind: "dailyLimit", resetAt }
    case "VOCAB_RATE_LIMITED":
      return { kind: "rateLimited", resetAt }
    default:
      break
  }
  if (error.status === 401) return { kind: "signedOut" }
  if (error.status >= 500) return { kind: "offline" }
  return { kind: "error" }
}

/** Records the server will never take, whoever sends them: sending them again cannot help. */
function isUnsendable(failure: DifficultWordsFailure) {
  return failure.kind === "signedOut" || failure.kind === "restricted" || failure.kind === "error"
}

function lemmaKey(lang: VocabLang, lemma: string) {
  return `${lang}\u0000${lemma}`
}

/** Today's UTC date, as `YYYY-MM-DD`. */
function utcDay() {
  return new Date().toISOString().slice(0, 10)
}

/** The lemmas seen on one UTC day, each with the version that marked it when it was first seen. */
interface SeenToday {
  day: string
  /** By `lemmaKey`. */
  versions: Array<[string, number]>
}

/**
 * The records still to be stored, oldest first, and the seen words still to
 * be sent.
 *
 * An undo goes in the same request as the record it takes back or a later
 * one, never while that record is on its way in another: the server acks an
 * undo of a record it has not stored yet and does nothing, and the record,
 * sent again, would then stand.
 *
 * One request names at most VOCAB_JUDGE_MAX_LANGS languages in its records
 * and seen words together; the rest go in the next one.
 *
 * The lemmas seen today are kept in session storage, cleared each UTC day
 * and when the account changes.
 */
export class DifficultWordsOutbox {
  private events: VocabEvent[] = []
  /** By language and version. */
  private readonly seen = new Map<string, { lang: VocabLang; v: number; words: Set<string> }>()
  /** The lemmas seen today, by `lemmaKey`, each with the version it was first seen under. */
  private seenToday = { day: utcDay(), versions: new Map<string, number>() }
  private seenTimer: ReturnType<typeof setTimeout> | null = null
  private readonly inFlight = new Set<string>()
  /** Handed to a request at least once, or left from before: the server may have them. */
  private readonly attempted = new Set<string>()
  /** By record id: called once the request carrying it settles. */
  private readonly settleWaiters = new Map<string, Array<() => void>>()
  private loaded: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private retries = 0

  constructor(private readonly send: (input: VocabJudgeInput) => Promise<{ acked: string[] }>) {}

  private load() {
    this.loaded ??= Promise.all([
      storage
        .getItem<VocabEvent[]>(OUTBOX_KEY)
        .then((saved) => {
          if (!Array.isArray(saved)) return
          const known = new Set(this.events.map((event) => event.id))
          const left = saved.filter((event) => !known.has(event.id))
          // They may have gone out before the worker was torn down.
          for (const event of left) this.attempted.add(event.id)
          this.events = [...left, ...this.events]
          if (this.events.length > 0) this.schedule(FLUSH_DELAY_MS)
        })
        .catch((error) => {
          log.warn("Failed to read the record queue", { error })
        }),
      storage
        .getItem<SeenToday>(SEEN_TODAY_KEY)
        .then((saved) => {
          if (saved?.day !== this.seenToday.day || !Array.isArray(saved.versions)) return
          this.seenToday.versions = new Map([...saved.versions, ...this.seenToday.versions])
        })
        .catch((error) => {
          log.warn("Failed to read the words seen today", { error })
        }),
    ]).then(() => {})
    return this.loaded
  }

  /** The lemmas seen today, emptied when the UTC day changes. */
  private today() {
    const day = utcDay()
    if (this.seenToday.day !== day) this.seenToday = { day, versions: new Map() }
    return this.seenToday.versions
  }

  private persistSeenToday() {
    const { day, versions } = this.seenToday
    void storage
      .setItem<SeenToday>(SEEN_TODAY_KEY, { day, versions: [...versions] })
      .catch((error) => {
        log.warn("Failed to save the words seen today", { error })
      })
  }

  /**
   * A record of a marked word seen today counts in the bin it was seen in:
   * its `hl` becomes the version that marked it then.
   */
  private withSeenVersion(event: VocabEvent): VocabEvent {
    // An answer to a spot-check is counted in no bin.
    if (event.kind === "undo" || event.kind === "answer") return event
    if (event.hl === undefined || event.lemma === undefined) return event
    const seenV = this.today().get(lemmaKey(event.lang, event.lemma))
    return seenV === undefined || seenV === event.hl ? event : { ...event, hl: seenV }
  }

  /** Starts the queue: records left from before are sent. */
  start() {
    void this.load()
  }

  private persist() {
    void storage.setItem(OUTBOX_KEY, this.events).catch((error) => {
      log.warn("Failed to save the record queue", { error })
    })
  }

  /** Queues records. An undo of a record no request has carried yet drops it instead: neither goes. */
  async add(events: VocabEvent[]) {
    await this.load()
    const known = new Set(this.events.map((event) => event.id))
    const added: VocabEvent[] = []
    let dropped = false
    for (const event of events) {
      if (known.has(event.id)) continue
      known.add(event.id)
      if (event.kind === "undo" && this.isUnsent(event.target)) {
        this.events = this.events.filter((other) => other.id !== event.target)
        dropped = true
        continue
      }
      added.push(this.withSeenVersion(event))
    }
    if (added.length === 0) {
      if (dropped) this.persist()
      return
    }
    this.events.push(...added)
    this.persist()
    this.retries = 0
    this.schedule(FLUSH_DELAY_MS)
  }

  private isUnsent(id: string) {
    return (
      !this.inFlight.has(id) &&
      !this.attempted.has(id) &&
      this.events.some((event) => event.id === id)
    )
  }

  /**
   * Waits until no record the undos among `events` take back is on its way,
   * so a request carrying them can judge with the undos counted.
   */
  async afterTargets(events: VocabEvent[]) {
    const waits: Promise<void>[] = []
    for (const event of events) {
      if (event.kind !== "undo" || !this.inFlight.has(event.target)) continue
      const target = event.target
      waits.push(
        new Promise((resolve) => {
          const waiters = this.settleWaiters.get(target)
          if (waiters) waiters.push(resolve)
          else this.settleWaiters.set(target, [resolve])
        }),
      )
    }
    await Promise.all(waits)
  }

  /** The oldest records not already on their way, marked as on their way. */
  async take(): Promise<VocabEvent[]> {
    await this.load()
    const queued = new Set(this.events.map((event) => event.id))
    const taken: VocabEvent[] = []
    const takenIds = new Set<string>()
    const langs = new Set<VocabLang>()
    for (const event of this.events) {
      if (taken.length >= VOCAB_JUDGE_MAX_EVENTS) break
      if (this.inFlight.has(event.id)) continue
      // Its record is on its way in another request: the undo waits for it.
      if (event.kind === "undo" && queued.has(event.target) && !takenIds.has(event.target)) continue
      // A language past the limit waits for the next request, its own records still in order.
      if (!langs.has(event.lang) && langs.size >= VOCAB_JUDGE_MAX_LANGS) continue
      langs.add(event.lang)
      taken.push(event)
      takenIds.add(event.id)
    }
    for (const event of taken) {
      this.inFlight.add(event.id)
      this.attempted.add(event.id)
    }
    if (taken.length > 0 && this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    return taken
  }

  /** After a request that carried `sent`: the stored ones leave the queue. */
  settle(sent: VocabEvent[], result: { acked: string[] } | { failure: DifficultWordsFailure }) {
    for (const event of sent) this.inFlight.delete(event.id)
    if (sent.length === 0) return
    const drop =
      "acked" in result
        ? new Set(result.acked)
        : isUnsendable(result.failure)
          ? new Set(sent.map((event) => event.id))
          : new Set<string>()
    if (drop.size > 0) {
      this.events = this.events.filter((event) => !drop.has(event.id))
      for (const id of drop) this.attempted.delete(id)
      this.persist()
    }
    // The requests waiting on these go on once this returns, with the queue as it is now.
    for (const event of sent) {
      for (const resolve of this.settleWaiters.get(event.id) ?? []) resolve()
      this.settleWaiters.delete(event.id)
    }
    // Sent and still queued, a failure or a record the server did not take:
    // tried again a little later, a few times, never straight away.
    if (sent.some((event) => !drop.has(event.id))) {
      const delay = RETRY_DELAYS_MS[this.retries]
      this.retries += 1
      if (delay !== undefined) this.schedule(delay)
      return
    }
    this.retries = 0
    // More than one request carries.
    if (this.events.some((event) => !this.inFlight.has(event.id))) this.schedule(0)
  }

  /**
   * Drops every record and seen word not stored yet, and the lemmas seen
   * today: the account changed, and they say nothing about the new one. A
   * request already on its way went as the account that made them.
   */
  async clear() {
    await this.load()
    this.events = []
    this.attempted.clear()
    this.seen.clear()
    this.seenToday = { day: utcDay(), versions: new Map() }
    this.retries = 0
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.seenTimer) clearTimeout(this.seenTimer)
    this.seenTimer = null
    this.persist()
    this.persistSeenToday()
  }

  /** Queues marked words the reader saw, to go with the next request: each lemma once a UTC day. */
  async addSeen(words: DifficultWordSeen[]) {
    await this.load()
    const today = this.today()
    let added = false
    for (const { lang, v, word, lemma } of words) {
      const lemmaId = lemmaKey(lang, lemma)
      if (today.has(lemmaId)) continue
      today.set(lemmaId, v)
      added = true
      const key = `${lang}\u0000${v}`
      let group = this.seen.get(key)
      if (!group) {
        group = { lang, v, words: new Set() }
        this.seen.set(key, group)
      }
      group.words.add(word)
    }
    if (!added) return
    this.persistSeenToday()
    if (!this.seenTimer) this.scheduleSeen(SEEN_FLUSH_DELAY_MS)
  }

  /**
   * The seen words a request carrying `events` can take too, taken out for
   * good: at most VOCAB_SEEN_MAX_WORDS, in the languages the records name or
   * in others up to VOCAB_JUDGE_MAX_LANGS in all.
   */
  takeSeen(events: VocabEvent[]): VocabSeen[] {
    const langs = new Set<VocabLang>(events.map((event) => event.lang))
    const taken: VocabSeen[] = []
    let room = VOCAB_SEEN_MAX_WORDS
    for (const [key, group] of this.seen) {
      if (room === 0) break
      if (!langs.has(group.lang)) {
        if (langs.size >= VOCAB_JUDGE_MAX_LANGS) continue
        langs.add(group.lang)
      }
      const words = [...group.words].slice(0, room)
      for (const word of words) group.words.delete(word)
      if (group.words.size === 0) this.seen.delete(key)
      taken.push({ lang: group.lang, v: group.v, words })
      room -= words.length
    }
    return taken
  }

  /**
   * After a request: seen words it had no room for go straight after one
   * that went through, and a while after one that failed.
   */
  settleSeen(ok: boolean) {
    if (this.seen.size === 0) {
      if (this.seenTimer) clearTimeout(this.seenTimer)
      this.seenTimer = null
      return
    }
    if (ok) this.scheduleSeen(0)
    else if (!this.seenTimer) this.scheduleSeen(SEEN_FLUSH_DELAY_MS)
  }

  private scheduleSeen(delay: number) {
    if (this.seenTimer) clearTimeout(this.seenTimer)
    this.seenTimer = setTimeout(() => {
      this.seenTimer = null
      void this.flush()
    }, delay)
  }

  private schedule(delay: number) {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, delay)
  }

  /** Sends the queue on its own, when no page request came to carry it. */
  async flush() {
    const events = await this.take()
    const seen = this.takeSeen(events)
    if (events.length === 0 && seen.length === 0) return
    try {
      const output = await this.send({
        ...(events.length > 0 && { events }),
        ...(seen.length > 0 && { seen }),
      })
      this.settle(events, { acked: output.acked })
      this.settleSeen(true)
    } catch (error) {
      const failure = toDifficultWordsFailure(error)
      log.warn("Failed to send records", { failure: failure.kind })
      this.settle(events, { failure })
      this.settleSeen(false)
    }
  }
}

interface CachedAccess {
  access: Exclude<DifficultWordsAccess, "unknown">
  cachedAt: number
}

/**
 * The latest version of the reader's threshold in each language, as the
 * answers give it. Within one account a version only goes up, so a higher
 * one is newer, whichever tab's request found it.
 */
export class ThresholdVersions {
  private readonly latest = new Map<VocabLang, number>()
  /** Bumped when the account changes: answers to requests sent before then are another's. */
  private account = 0

  /** Taken before a request goes, and handed back with its answer. */
  get stamp() {
    return this.account
  }

  /** The versions in an answer that are newer than any before, now the latest. */
  newer(versions: VocabLangVersion[] | undefined, stamp: number): VocabLangVersion[] {
    if (!versions || stamp !== this.account) return []
    const newer = versions.filter(({ lang, v }) => v > (this.latest.get(lang) ?? 0))
    for (const { lang, v } of newer) this.latest.set(lang, v)
    return newer
  }

  clear() {
    this.latest.clear()
    this.account += 1
  }
}

/** Marking on in a tab: the site it was switched on for, none for a page with no origin (a local file). */
interface TabMarking {
  origin: string | null
}

function tabMarkingKey(tabId: number): `${typeof TAB_MARKING_KEY_PREFIX}.${number}` {
  return `${TAB_MARKING_KEY_PREFIX}.${tabId}`
}

/** Whether marking switched on for `marking`'s site stays on at `url`: a page with no origin keeps it only until the tab loads another. */
export function isTabMarkingInScope(marking: TabMarking, url: string) {
  return marking.origin !== null && marking.origin === getPageTranslationOriginScope(url)
}

async function getTabMarking(tabId: number): Promise<TabMarking | null> {
  try {
    return await storage.getItem<TabMarking>(tabMarkingKey(tabId))
  } catch (error) {
    log.warn("Failed to read the tab's marking", { error })
    return null
  }
}

/** The last step taken on each tab's marking, while one is under way. */
const tabMarkingSteps = new Map<number, Promise<void>>()

/**
 * Runs `step` on a tab's marking once the steps before it are done. A page
 * and a navigation of the tab can come at once: going Back to a page the
 * browser kept, the page says it still marks as the tab's commit is cleaned
 * up, and the cleanup must not read the record before and remove it after.
 */
function inTabOrder<T>(tabId: number, step: () => Promise<T>): Promise<T> {
  const result = (tabMarkingSteps.get(tabId) ?? Promise.resolve()).then(step)
  const done = result.then(
    () => {},
    () => {},
  )
  tabMarkingSteps.set(tabId, done)
  void done.then(() => {
    if (tabMarkingSteps.get(tabId) === done) tabMarkingSteps.delete(tabId)
  })
  return result
}

let accessInflight: Promise<DifficultWordsAccess> | null = null
let activeOutbox: DifficultWordsOutbox | null = null
let activeVersions: ThresholdVersions | null = null

/** The tabs of every open page, but the one given. */
async function pageTabs(exceptTabId?: number): Promise<number[]> {
  const tabs = await browser.tabs.query({ url: PAGE_URLS })
  return tabs.flatMap((tab) => (tab.id === undefined || tab.id === exceptTabId ? [] : [tab.id]))
}

/** Tells every open page's top frame, the one whose request or level brought it included. */
async function tellPages(change: DifficultWordsThresholdChange) {
  for (const tabId of await pageTabs()) {
    void sendMessage("difficultWordsThresholdChanged", change, { tabId, frameId: 0 }).catch(
      () => {},
    )
  }
}

/**
 * The auth cookie changed, so the account may have: the records not sent
 * yet are dropped, since the server would count them for whoever is signed in
 * now, and so are the lemmas seen today and the versions known. Every page
 * drops its marks and judges again.
 */
export async function resetDifficultWordsAccount(): Promise<void> {
  activeVersions?.clear()
  await activeOutbox?.clear()
  await tellPages({ kind: "account" })
}

/** Drops the verdict: the auth cookie changed, so the account may have. */
export async function clearDifficultWordsAccessCache(): Promise<void> {
  try {
    await storage.removeItem(ACCESS_CACHE_KEY)
  } catch (error) {
    log.warn("Failed to clear the access cache", { error })
  }
}

async function readCachedAccess(): Promise<DifficultWordsAccess | null> {
  try {
    const cached = await storage.getItem<CachedAccess>(ACCESS_CACHE_KEY)
    return cached && Date.now() - cached.cachedAt <= ACCESS_TTL_MS ? cached.access : null
  } catch {
    return null
  }
}

let lookingAtAccount: Promise<void> = Promise.resolve()

/** Runs `look` once the looks at the account before it are done. Never rejects. */
function lookAtAccount(look: () => Promise<void>): Promise<void> {
  lookingAtAccount = lookingAtAccount
    .then(look)
    .catch((error) => log.error("Failed to look at the account", { error }))
  return lookingAtAccount
}

/**
 * The session cookie changed: what is kept here goes (see
 * `resetDifficultWordsAccount`) if the session the API sees is not the one it
 * was kept for. The API sets the cookie again, with the same value, whenever it
 * extends the session, and nothing else tells that from a sign-in once the
 * browser or the extension has restarted. So the session the API sees is kept
 * across restarts, as a digest of its cookies (see `keepFirstSession`). A
 * sign-in in a private window changes nothing: the requests from here carry
 * the cookies of the normal windows. With no telling, the state goes.
 */
export function noteDifficultWordsAccount(): Promise<void> {
  return lookAtAccount(async () => {
    const session = await readApiSession()
    if (session === null) {
      await resetDifficultWordsAccount()
      return
    }
    const keptFor = await storage.getItem<string>(ACCOUNT_KEY)
    if (session === keptFor) return
    await storage.setItem(ACCOUNT_KEY, session)
    if (keptFor !== null) await resetDifficultWordsAccount()
  })
}

/**
 * With no session kept yet, just installed or updated, takes the one the API
 * sees now as the one the state is kept for, so that the first sign-in as
 * someone else is told from it.
 */
function keepFirstSession(): Promise<void> {
  return lookAtAccount(async () => {
    if ((await storage.getItem<string>(ACCOUNT_KEY)) !== null) return
    const session = await readApiSession()
    if (session !== null) await storage.setItem(ACCOUNT_KEY, session)
  })
}

async function checkAccess(): Promise<DifficultWordsAccess> {
  if (!(await mayBeSignedIn())) return "signedOut"
  try {
    const status = await backgroundOrpcClient.featureAccess.status({
      featureKey: GATED_FEATURES.difficult_words,
    })
    return status.allowed ? "allowed" : "denied"
  } catch (error) {
    if (error instanceof ORPCError && (error.code === "UNAUTHORIZED" || error.status === 401)) {
      return "signedOut"
    }
    // The server no longer knows the key: the feature left the gated list
    // when it opened to everyone.
    if (error instanceof ORPCError && error.code === "BAD_REQUEST") return "allowed"
    log.warn("Access check failed", { error })
    return "unknown"
  }
}

function fetchAccess(): Promise<DifficultWordsAccess> {
  accessInflight ??= checkAccess()
    .then(async (access) => {
      if (access !== "unknown") await cacheAccess(access)
      return access
    })
    .finally(() => {
      accessInflight = null
    })
  return accessInflight
}

async function cacheAccess(access: Exclude<DifficultWordsAccess, "unknown">) {
  await storage
    .setItem<CachedAccess>(ACCESS_CACHE_KEY, { access, cachedAt: Date.now() })
    .catch(() => {})
}

export function setupDifficultWordsHandlers() {
  void keepFirstSession()
  const versions = new ThresholdVersions()
  activeVersions = versions
  /** Asks the server; a newer threshold in the answer goes to every page. */
  const judge = async (input: VocabJudgeInput): Promise<VocabJudgeOutput> => {
    const stamp = versions.stamp
    const output = await backgroundOrpcClient.vocab.judge(input)
    const newer = versions.newer(output.versions, stamp)
    if (newer.length > 0) {
      tellPages({ kind: "versions", versions: newer }).catch((error) => {
        log.warn("Failed to tell the pages of a newer threshold", { error })
      })
    }
    return output
  }
  const outbox = new DifficultWordsOutbox(judge)
  activeOutbox = outbox
  outbox.start()

  onMessage("getDifficultWordsAccess", async (message) => {
    if (message.data?.fresh) return await fetchAccess()
    return (await readCachedAccess()) ?? (await fetchAccess())
  })

  onMessage("judgeDifficultWords", async (message) => {
    const { own, blocks, events: newEvents, ask } = message.data
    if (newEvents?.length) {
      await outbox.add(newEvents)
      await outbox.afterTargets(newEvents)
    }
    const events = await outbox.take()
    const seen = outbox.takeSeen(events)
    try {
      const output = await judge({
        ...(own ? { own } : {}),
        ...(events.length > 0 ? { events } : {}),
        ...(seen.length > 0 ? { seen } : {}),
        blocks,
        ...(ask ? { ask: true } : {}),
      })
      outbox.settle(events, { acked: output.acked })
      outbox.settleSeen(true)
      return { ok: true as const, output }
    } catch (error) {
      const failure = toDifficultWordsFailure(error)
      outbox.settle(events, { failure })
      outbox.settleSeen(false)
      // The judge is the fresher verdict: the controls that ask for access hide with it.
      if (failure.kind === "signedOut") await cacheAccess("signedOut")
      else if (failure.kind === "restricted") await cacheAccess("denied")
      return { ok: false as const, failure }
    }
  })

  onMessage("recordDifficultWordEvents", async (message) => {
    await outbox.add(message.data.events)
  })

  onMessage("recordDifficultWordsSeen", async (message) => {
    await outbox.addSeen(message.data.seen)
  })

  // A word the reader knows is unmarked in every open page, not just this one.
  onMessage("broadcastDifficultWordLemma", async (message) => {
    for (const tabId of await pageTabs(message.sender?.tab?.id)) {
      void sendMessage("difficultWordLemmaChanged", message.data, { tabId, frameId: 0 }).catch(
        () => {},
      )
    }
  })

  // A level picked, in a page or the settings, marks its language anew in every page.
  onMessage("broadcastDifficultWordsLevel", async (message) => {
    await tellPages({ kind: "level", ...message.data })
  })

  setupTabMarking()
  setupFrameRelay((events) => outbox.add(events))
}

/**
 * Marking on in a tab stays on for the pages it loads on the same site, as
 * page translation does: the top frame of each asks, and starts marking again.
 * Switched off by the reader, or the tab gone to another site or closed, it
 * is forgotten.
 */
function setupTabMarking() {
  onMessage("getDifficultWordsTabMarking", async (message) => {
    const tabId = message.sender?.tab?.id
    if (tabId === undefined || message.sender?.frameId !== 0) return false
    return inTabOrder(tabId, async () => (await getTabMarking(tabId)) !== null)
  })

  onMessage("setDifficultWordsTabMarking", async (message) => {
    const tabId = message.sender?.tab?.id
    if (tabId === undefined || message.sender?.frameId !== 0) return
    const key = tabMarkingKey(tabId)
    const url = message.sender?.url ?? message.sender?.tab?.url
    try {
      await inTabOrder(tabId, async () => {
        if (!message.data.enabled) {
          await storage.removeItem(key)
          return
        }
        await storage.setItem<TabMarking>(key, {
          origin: url ? getPageTranslationOriginScope(url) : null,
        })
      })
    } catch (error) {
      log.warn("Failed to save the tab's marking", { error })
    }
  })

  browser.tabs.onRemoved.addListener((tabId) => {
    void inTabOrder(tabId, () => storage.removeItem(tabMarkingKey(tabId))).catch(() => {})
  })

  browser.webNavigation?.onCommitted.addListener((details) => {
    if (details.frameId !== 0) return
    void inTabOrder(details.tabId, async () => {
      const marking = await getTabMarking(details.tabId)
      if (!marking || isTabMarkingInScope(marking, details.url)) return
      await storage.removeItem(tabMarkingKey(details.tabId))
    }).catch((error) => log.warn("Failed to clear the tab's marking", { error }))
  })
}

/**
 * Passes on what the page's marking, in a tab's top frame, and the book
 * sections that mark their own words, frames of it, say to each other (see
 * utils/difficult-words/frames.ts). A frame the page names that is no longer
 * there is gone: the page hears so, in case the frame's own goodbye was lost.
 * An undo sent with a word marked again in it is recorded here instead, as
 * the reader may undo "I know it" just after leaving the section.
 */
function setupFrameRelay(record: (events: VocabEvent[]) => Promise<void>) {
  onMessage("sendDifficultWordsFrameEvent", (message) => {
    const tabId = message.sender?.tab?.id
    const frameId = message.sender?.frameId
    if (tabId === undefined || frameId === undefined || frameId === 0) return
    void sendMessage(
      "difficultWordsFrameEvent",
      { frameId, ...message.data },
      { tabId, frameId: 0 },
    ).catch(() => {})
  })

  onMessage("sendDifficultWordsFrameCommand", (message) => {
    const tabId = message.sender?.tab?.id
    if (tabId === undefined || message.sender?.frameId !== 0) return
    const { target, command } = message.data
    if (!target) {
      void sendMessage("difficultWordsFrameCommand", { command }, tabId).catch(() => {})
      return
    }
    void sendMessage(
      "difficultWordsFrameCommand",
      { instance: target.instance, command },
      { tabId, frameId: target.frameId },
    ).catch(() => {
      const events =
        command.kind === "showLemma" || command.kind === "refreshVisible"
          ? command.events
          : undefined
      if (events?.length) {
        record(events).catch((error) => log.warn("Failed to record an undo", { error }))
      }
      void sendMessage(
        "difficultWordsFrameEvent",
        { ...target, event: { kind: "gone" } },
        { tabId, frameId: 0 },
      ).catch(() => {})
    })
  })
}
