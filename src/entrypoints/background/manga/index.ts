import type { MangaUsage } from "@read-frog/api-contract"
import type { Browser } from "#imports"
import type { PreparedMangaPage } from "./page-source"
import type { MangaCallFailure } from "./translate"
import type {
  MangaAccess,
  MangaFailure,
  MangaPortRequest,
  MangaPortResponse,
  MangaPrepareResult,
  MangaReadFailure,
  MangaSourceRequest,
} from "@/utils/manga/protocol"
import { ORPCError } from "@orpc/client"
import { MANGA_RATE_BURST, MANGA_RATE_REFILL_MS, MangaUsageSchema } from "@read-frog/api-contract"
import { GATED_FEATURES } from "@read-frog/definitions"
import { z } from "zod"
import { browser, storage } from "#imports"
import { mayBeSignedIn, readApiSession } from "@/utils/auth/api-session"
import { bytesToBase64 } from "@/utils/base64"
import { createLogger } from "@/utils/logging/logger"
import { MANGA_PORT_NAME } from "@/utils/manga/protocol"
import { onMessage } from "@/utils/message"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { captureMangaEventInBackground } from "../analytics"
import { setupMangaCanvasRecorder } from "./canvas-recorder"
import { fetchMangaImage, MangaImageFetchError } from "./fetch-image"
import { MangaSkippedPageError, MangaUnreadablePageError, prepareMangaPage } from "./page-source"
import { classifyMangaError, requestMangaPage } from "./translate"
import { MANGA_MAX_BUSY_WAIT_MS, MangaQueueBusyError, MangaUploadQueue } from "./upload-queue"

const log = createLogger("background/manga")

/** Every page with the manga button asks, so the verdict is kept a while; a new session asks again. */
const ACCESS_TTL_MS = 60 * 60_000
/** A refusal, for less: someone let in since would find no button, whatever they switch or reload. */
const REFUSED_ACCESS_TTL_MS = 5 * 60_000
const ACCESS_CACHE_KEY = "session:mangaAccess" as const
/** The site each tab has manga translation on for: on stays on for the next chapter, in that tab. */
const TAB_SITES_KEY = "session:mangaTabSites" as const
/**
 * How long the API may take over a question about the account. A click on the button waits for
 * the answer: one that never comes counts as an API that can't be reached.
 */
const ACCOUNT_TIMEOUT_MS = 10_000

const accessCacheSchema = z.object({
  access: z.enum(["allowed", "denied", "signedOut"]),
  session: z.string().nullable(),
  cachedAt: z.number(),
})

interface Job {
  id: string
  port: Browser.runtime.Port
  priority: number
  controller: AbortController
  /** A request for the page is under way: the server may be working on it. */
  sent: boolean
  /**
   * The reader moved on while it was sent: it goes on, unless the server turns out not to have its
   * picture, or no room for it.
   */
  letGo: boolean
  /** The `startsAt` last told to the page, so a change too small to show isn't sent. */
  toldStartsAt: number | null
}

const jobs = new Map<string, Job>()
const queue = new MangaUploadQueue(
  { burst: MANGA_RATE_BURST, refillMs: MANGA_RATE_REFILL_MS },
  tellQueuedPages,
)

function post(port: Browser.runtime.Port, message: MangaPortResponse) {
  try {
    port.postMessage(message)
  } catch {
    // The page went away; its jobs end with the port.
  }
}

function tellQueuedPages() {
  for (const job of jobs.values()) {
    if (!queue.isWaiting(job.id)) continue
    const startsAt = queue.startsAt(job.id)
    if (startsAt === null) continue
    if (job.toldStartsAt !== null && Math.abs(startsAt - job.toldStartsAt) < 500) continue
    job.toldStartsAt = startsAt
    post(job.port, { type: "queued", id: job.id, startsAt })
  }
}

function rememberUsage(usage: MangaUsage) {
  queue.setRate(usage.rate)
}

function toPageFailure(failure: MangaCallFailure): MangaFailure {
  switch (failure.code) {
    case "signedOut":
      return { kind: "signedOut" }
    case "restricted":
      return { kind: "restricted" }
    case "quota":
      return { kind: "quota", data: failure.data }
    case "credit":
      return { kind: "credit", resetAt: failure.resetAt }
    case "rejected":
      return { kind: "rejected" }
    default:
      return { kind: "failed" }
  }
}

function toReadFailure(error: unknown): MangaReadFailure {
  if (error instanceof MangaImageFetchError) {
    return { reason: error.refused ? "refused" : "unreachable", status: error.status }
  }
  if (!(error instanceof MangaUnreadablePageError)) {
    log.warn("Could not read a manga page", { error })
  }
  return { reason: "unusable", status: null }
}

const REFUSED_BEFORE_BUCKET: readonly MangaCallFailure["code"][] = [
  "signedOut",
  "restricted",
  "quota",
  // Now and then only once the page is read, when other calls spent what was left meanwhile.
  "credit",
  // Now and then only once the GPU can't decode the picture.
  "rejected",
  "badRequest",
  "imageRequired",
]

/**
 * Refusals the server makes before it takes tokens, always or nearly so: the request's tokens
 * count as still there. Where they aren't, the next page may go too early, and comes back to the
 * line.
 */
function refusedBeforeBucket(failure: MangaCallFailure): boolean {
  return REFUSED_BEFORE_BUCKET.includes(failure.code)
}

async function translatePage(
  job: Job,
  source: MangaSourceRequest,
  targetLanguage: string,
): Promise<void> {
  const { signal } = job.controller
  let prepared: PreparedMangaPage
  try {
    prepared = await prepareMangaPage(source, signal)
  } catch (error) {
    if (signal.aborted) return
    if (error instanceof MangaSkippedPageError) {
      const failure: MangaFailure = { kind: "skipped", isLayer: error.isLayer }
      post(job.port, { type: "failure", id: job.id, failure })
      return
    }
    const failure: MangaFailure = { kind: "unreadable", ...toReadFailure(error) }
    post(job.port, { type: "failure", id: job.id, failure })
    return
  }
  // Cancelled meanwhile, it would wait in the line all the same, and hold up those behind it.
  if (signal.aborted) return

  const { fingerprint, page, pages } = prepared
  // A probe first, without the picture: a page the server knows needs no upload. A probe goes
  // holding its tokens, and its answer says what the server did with them: took them when it
  // translated the page (its text cached, not this language), not when it answered from its
  // cache or refused first. A page it doesn't know passes them on to the upload, which the
  // server takes them from once it has all of it.
  let deadline = Number.POSITIVE_INFINITY
  let withPage = false
  let held: number | null = null
  for (;;) {
    if (held === null) {
      const cost = queue.costOf(pages)
      const turn = queue.acquire(job.id, cost, job.priority, deadline)
      // The reader had moved on when the server refused it.
      if (job.letGo) stopJob(job.id, false)
      try {
        await turn
      } catch (error) {
        if (error instanceof MangaQueueBusyError) {
          post(job.port, { type: "failure", id: job.id, failure: { kind: "busy" } })
        }
        return
      }
      if (signal.aborted) {
        queue.release(cost)
        return
      }
      held = cost
    }
    const cost = held
    let taken = false
    const take = () => {
      if (!taken) queue.take(cost)
      taken = true
    }
    job.sent = true
    post(job.port, { type: "working", id: job.id })
    try {
      const answer = await requestMangaPage(
        withPage ? { fingerprint, targetLanguage, page } : { fingerprint, targetLanguage },
        signal,
        () => {
          if (withPage) take()
        },
      )
      if (answer.done.cached) returnTokens(taken, cost)
      else take()
      rememberUsage(answer.done.usage)
      post(job.port, { type: "result", id: job.id, result: answer.result })
      return
    } catch (error) {
      job.sent = false
      if (signal.aborted) {
        // The server may have taken them before it stopped.
        take()
        return
      }
      const failure = classifyMangaError(error)
      if (failure.code === "imageRequired" && !withPage) {
        if (job.letGo) {
          queue.release(cost)
          stopJob(job.id, false)
          return
        }
        withPage = true
        continue
      }
      if (failure.code === "rateLimited") {
        queue.rateLimited(cost, failure.retryAfterMs, taken)
        held = null
        deadline = Math.min(deadline, Date.now() + MANGA_MAX_BUSY_WAIT_MS)
        continue
      }
      if (refusedBeforeBucket(failure)) returnTokens(taken, cost)
      // A page that failed otherwise may have cost the server its tokens.
      else take()
      if (failure.code === "badRequest") log.warn("The API refused a manga page", { fingerprint })
      post(job.port, { type: "failure", id: job.id, failure: toPageFailure(failure) })
      return
    }
  }
}

/** Tokens of a request the server didn't take, whether they were counted as taken or still held. */
function returnTokens(taken: boolean, cost: number) {
  if (taken) queue.giveBack(cost)
  else queue.release(cost)
}

function startJob(
  port: Browser.runtime.Port,
  request: Extract<MangaPortRequest, { type: "translate" }>,
) {
  jobs.get(request.id)?.controller.abort()
  const job: Job = {
    id: request.id,
    port,
    priority: request.priority,
    controller: new AbortController(),
    sent: false,
    letGo: false,
    toldStartsAt: null,
  }
  jobs.set(job.id, job)
  void translatePage(job, request.source, request.targetLanguage)
    .catch((error: unknown) => {
      log.error("A manga page failed unexpectedly", { error })
      post(port, { type: "failure", id: job.id, failure: { kind: "failed" } })
    })
    .finally(() => {
      if (jobs.get(job.id) === job) jobs.delete(job.id)
    })
}

function stopJob(id: string, force: boolean) {
  const job = jobs.get(id)
  if (!job) return
  if (job.sent && !force) {
    job.letGo = true
    return
  }
  job.controller.abort()
  queue.cancel(id, new DOMException("Cancelled", "AbortError"))
  jobs.delete(id)
  // One the server refused waits again, and its page may still take it for sent.
  if (!force) post(job.port, { type: "failure", id, failure: { kind: "dropped" } })
}

/** The port a page's manga translation runs over; false for a port of something else. */
export function dispatchMangaPort(port: Browser.runtime.Port): boolean {
  if (port.name !== MANGA_PORT_NAME) return false
  port.onMessage.addListener((message: MangaPortRequest) => {
    switch (message?.type) {
      case "translate":
        startJob(port, message)
        break
      case "priority": {
        const job = jobs.get(message.id)
        if (job) {
          job.letGo = false
          job.priority = message.priority
          queue.setPriority(message.id, message.priority)
        }
        break
      }
      case "cancel":
        stopJob(message.id, message.force)
        break
      default:
        break
    }
  })
  // A closed tab, or a page that went on to another: none of its pages will be seen now, and
  // those stopped now take nothing from the allowance.
  port.onDisconnect.addListener(() => {
    for (const job of jobs.values()) if (job.port === port) stopJob(job.id, true)
  })
  return true
}

async function readCachedAccess(session: string | null): Promise<MangaAccess | null> {
  const parsed = accessCacheSchema.safeParse(await storage.getItem(ACCESS_CACHE_KEY))
  if (!parsed.success) return null
  const { access, session: cachedSession, cachedAt } = parsed.data
  const ttl = access === "denied" ? REFUSED_ACCESS_TTL_MS : ACCESS_TTL_MS
  if (cachedSession !== session || Date.now() - cachedAt > ttl) return null
  return access
}

async function cacheAccess(access: Exclude<MangaAccess, "unknown">, session: string | null) {
  await storage.setItem(ACCESS_CACHE_KEY, { access, session, cachedAt: Date.now() }).catch(() => {})
}

async function checkAccess(): Promise<MangaAccess> {
  try {
    const status = await backgroundOrpcClient.featureAccess.status(
      { featureKey: GATED_FEATURES.manga },
      { signal: AbortSignal.timeout(ACCOUNT_TIMEOUT_MS) },
    )
    return status.allowed ? "allowed" : "denied"
  } catch (error) {
    if (error instanceof ORPCError) {
      if (error.code === "UNAUTHORIZED" || error.status === 401) return "signedOut"
      // An API from before manga doesn't know the key yet: no access.
      if (error.code === "BAD_REQUEST") return "denied"
    }
    log.warn("Manga access check failed", { error })
    return "unknown"
  }
}

/** Whether the account may use manga translation, cached for every tab. */
export async function getMangaAccess(fresh = false): Promise<MangaAccess> {
  if (!(await mayBeSignedIn())) return "signedOut"
  const session = await readApiSession()
  if (!fresh) {
    const cached = await readCachedAccess(session)
    if (cached) return cached
  }
  const access = await checkAccess()
  if (access !== "unknown") await cacheAccess(access, session)
  return access
}

/** May this account use manga translation, and how much is left: asked as it turns on, and by the usage page. */
async function fetchMangaUsage(): Promise<MangaPrepareResult> {
  try {
    const signal = AbortSignal.timeout(ACCOUNT_TIMEOUT_MS)
    const usage = MangaUsageSchema.parse(await backgroundOrpcClient.manga.usage({}, { signal }))
    rememberUsage(usage)
    return { kind: "ok", usage }
  } catch (error) {
    const failure = classifyMangaError(error)
    if (failure.code === "signedOut") return { kind: "signedOut" }
    if (failure.code === "restricted") {
      await cacheAccess("denied", await readApiSession())
      return { kind: "restricted" }
    }
    log.warn("Manga usage failed", { error })
    return { kind: "unknown" }
  }
}

const tabSitesSchema = z.record(z.string(), z.string())

async function readTabSites(): Promise<Record<string, string>> {
  const parsed = tabSitesSchema.safeParse(await storage.getItem(TAB_SITES_KEY))
  return parsed.success ? parsed.data : {}
}

let tabSitesChange: Promise<unknown> = Promise.resolve()

function changeTabSites(change: (sites: Record<string, string>) => void) {
  const run = tabSitesChange.then(async () => {
    const sites = await readTabSites()
    change(sites)
    await storage.setItem(TAB_SITES_KEY, sites)
  })
  tabSitesChange = run.catch(() => undefined)
  return run
}

export function setupMangaHandlers(): void {
  setupMangaCanvasRecorder()
  onMessage("getMangaAccess", ({ data }) => getMangaAccess(data?.fresh ?? false))
  onMessage("fetchMangaUsage", () => fetchMangaUsage())
  onMessage("getMangaTabSite", async ({ sender }) => {
    const tabId = sender.tab?.id
    if (tabId === undefined) return null
    return (await readTabSites())[String(tabId)] ?? null
  })
  onMessage("setMangaTabSite", async ({ data, sender }) => {
    const tabId = sender.tab?.id
    if (tabId === undefined) return
    await changeTabSites((sites) => {
      if (data.site === null) delete sites[String(tabId)]
      else sites[String(tabId)] = data.site
    })
  })
  onMessage("fetchMangaImageBytes", async ({ data }) => {
    try {
      return { base64: bytesToBase64(await fetchMangaImage(data)) }
    } catch (error) {
      return toReadFailure(error)
    }
  })
  onMessage("reportMangaBlocked", async ({ data, sender }) => {
    await captureMangaEventInBackground(
      { event: "manga_image_blocked", properties: { rule_id: data.ruleId, status: data.status } },
      sender.tab,
    )
  })
  browser.tabs.onRemoved.addListener((tabId) => {
    void changeTabSites((sites) => {
      delete sites[String(tabId)]
    })
  })
}
