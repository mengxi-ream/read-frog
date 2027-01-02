import type { MangaUsage } from "@read-frog/api-contract"
import type { Browser } from "#imports"
import type { PreparedMangaPage } from "./page-source"
import type { MangaCallFailure } from "./translate"
import type {
  MangaFailure,
  MangaPortRequest,
  MangaPortResponse,
  MangaPrepareResult,
  MangaReadFailure,
  MangaSourceRequest,
  MangaTabMemory,
} from "@/utils/manga/protocol"
import {
  MANGA_RATE_BURST,
  MANGA_RATE_REFILL_MS,
  MangaUsageSchema,
  mangaPageCount,
} from "@read-frog/api-contract"
import { z } from "zod"
import { browser, storage } from "#imports"
import { bytesToBase64 } from "@/utils/base64"
import { createLogger } from "@/utils/logging/logger"
import { readMangaImageInfo } from "@/utils/manga/image-info"
import { MANGA_PORT_NAME } from "@/utils/manga/protocol"
import {
  changeMangaTabMemory,
  EMPTY_MANGA_TAB_MEMORY,
  TAB_MEMORIES_KEY,
} from "@/utils/manga/tab-memory"
import { onMessage } from "@/utils/message"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { captureMangaEventInBackground } from "../analytics"
import { ACCOUNT_TIMEOUT_MS, getMangaAccess, keepMangaRefusal } from "./access"
import { forgetAdaptedSite, keepAdaptedSite } from "./adapted-sites"
import { recordTab, setupMangaCanvasRecorder } from "./canvas-recorder"
import { fetchMangaImage, MangaImageFetchError } from "./fetch-image"
import { MangaSkippedPageError, MangaUnreadablePageError, prepareMangaPage } from "./page-source"
import { dispatchMangaReadPort } from "./read-leave"
import { dropLeftoverRules } from "./session-rules"
import { classifyMangaError, requestMangaPage } from "./translate"
import { MANGA_MAX_BUSY_WAIT_MS, MangaQueueBusyError, MangaUploadQueue } from "./upload-queue"

const log = createLogger("background/manga")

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

const MAX_ANSWERED = 500
/**
 * What the server has answered in full, by `answerKey`. It keeps most of these answers, and takes no
 * tokens to give one again, so the page is asked for without waiting in the line. One it didn't keep,
 * such as a translation that was cut short, may cost tokens again, or has the page go in the line
 * after all. Where each page has a document of its own, the page the reader turns to is asked for
 * again, and the tokens may all have gone on it just before.
 * In memory, as the bucket is: a background that starts anew counts a full one.
 */
const answered = new Set<string>()

function answerKey(fingerprint: string, targetLanguage: string): string {
  return `${targetLanguage} ${fingerprint}`
}

function rememberAnswer(key: string) {
  answered.delete(key)
  answered.add(key)
  if (answered.size > MAX_ANSWERED) answered.delete(answered.values().next().value!)
}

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

export function toReadFailure(error: unknown): MangaReadFailure {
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

/** What a page counts, as far as that can be told before its picture is here. */
function expectedPages(source: MangaSourceRequest): number {
  const size = source.kind === "canvas" ? source : source.shown
  return size?.width && size.height ? mangaPageCount(size.width, size.height) : 1
}

async function translatePage(
  job: Job,
  source: MangaSourceRequest,
  targetLanguage: string,
): Promise<void> {
  const { signal } = job.controller
  queue.expect(job.id, queue.costOf(expectedPages(source)), job.priority)
  let prepared: PreparedMangaPage
  try {
    prepared = await prepareMangaPage(source, signal, job.port.sender?.tab)
  } catch (error) {
    if (signal.aborted) return
    if (error instanceof MangaSkippedPageError) {
      queue.cancel(job.id, error)
      const failure: MangaFailure = { kind: "skipped", isLayer: error.isLayer }
      post(job.port, { type: "failure", id: job.id, failure })
      return
    }
    // Its place in the line stays: the page may read the picture itself, and ask again.
    const failure: MangaFailure = { kind: "unreadable", ...toReadFailure(error) }
    post(job.port, { type: "failure", id: job.id, failure })
    return
  }
  // Cancelled meanwhile, it would wait in the line all the same, and hold up those behind it.
  if (signal.aborted) return

  const { fingerprint, page, pages } = prepared
  // A probe first, without the picture: a page the server knows needs no upload. A probe goes
  // holding its tokens, but for a page in `answered`, and its answer says what the server did
  // with them: took them when it translated the page (its text cached, not this language), not
  // when it answered from its cache or refused first. A page it doesn't know passes them on to
  // the upload, which the server takes them from once it has all of it.
  let deadline = Number.POSITIVE_INFINITY
  let withPage = false
  const key = answerKey(fingerprint, targetLanguage)
  let held: number | null = answered.has(key) ? 0 : null
  if (held === 0) queue.cancel(job.id, null)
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
        take,
      )
      if (answer.done.cached) queue.giveBack(cost)
      rememberUsage(answer.done.usage)
      rememberAnswer(key)
      post(job.port, { type: "result", id: job.id, result: answer.result })
      return
    } catch (error) {
      job.sent = false
      if (signal.aborted) {
        if (!taken) queue.release(cost)
        return
      }
      const failure = classifyMangaError(error)
      if (cost === 0 && (failure.code === "imageRequired" || failure.code === "rateLimited")) {
        // The server doesn't have the answer: the page needs tokens, as any other.
        held = null
        continue
      }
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
      if (failure.code === "restricted") await keepMangaRefusal()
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
  if (job?.sent && !force) {
    job.letGo = true
    return
  }
  job?.controller.abort()
  // Also the place kept for a page whose picture couldn't be had: its job has ended.
  queue.cancel(id, new DOMException("Cancelled", "AbortError"))
  if (!job) return
  jobs.delete(id)
  // One the server refused waits again, and its page may still take it for sent.
  if (!force) post(job.port, { type: "failure", id, failure: { kind: "dropped" } })
}

/** The ports a page's manga translation runs over; false for a port of something else. */
export function dispatchMangaPort(port: Browser.runtime.Port): boolean {
  if (dispatchMangaReadPort(port)) return true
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
        }
        queue.setPriority(message.id, message.priority)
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

/** May this account use manga translation, and how much is left. */
export async function fetchMangaUsage(): Promise<MangaPrepareResult> {
  try {
    const signal = AbortSignal.timeout(ACCOUNT_TIMEOUT_MS)
    const usage = MangaUsageSchema.parse(await backgroundOrpcClient.manga.usage({}, { signal }))
    rememberUsage(usage)
    return { kind: "ok", usage }
  } catch (error) {
    const failure = classifyMangaError(error)
    if (failure.code === "signedOut") return { kind: "signedOut" }
    if (failure.code === "restricted") {
      await keepMangaRefusal()
      return { kind: "restricted" }
    }
    log.warn("Manga usage failed", { error })
    return { kind: "unknown" }
  }
}

const tabMemoriesSchema: z.ZodType<Record<string, MangaTabMemory>> = z.record(
  z.string(),
  z.object({ on: z.string().nullable(), ranOut: z.boolean(), off: z.array(z.string()) }),
)

async function readTabMemories(): Promise<Record<string, MangaTabMemory>> {
  const parsed = tabMemoriesSchema.safeParse(await storage.getItem(TAB_MEMORIES_KEY))
  return parsed.success ? parsed.data : {}
}

let tabMemoriesChange: Promise<unknown> = Promise.resolve()

function changeTabMemories(change: (memories: Record<string, MangaTabMemory>) => void) {
  const run = tabMemoriesChange.then(async () => {
    const memories = await readTabMemories()
    change(memories)
    await storage.setItem(TAB_MEMORIES_KEY, memories)
  })
  tabMemoriesChange = run.catch(() => undefined)
  return run
}

export function setupMangaHandlers(): void {
  setupMangaCanvasRecorder()
  void dropLeftoverRules()
  onMessage("getMangaAccess", ({ data }) => getMangaAccess(data?.fresh ?? false, data?.anyPage))
  onMessage("fetchMangaUsage", () => fetchMangaUsage())
  onMessage("getMangaTabMemory", async ({ sender }) => {
    return (await readTabMemories())[String(sender.tab?.id)] ?? EMPTY_MANGA_TAB_MEMORY
  })
  onMessage("changeMangaTabMemory", async ({ data, sender }) => {
    const tabId = sender.tab?.id
    if (tabId === undefined) return
    await changeTabMemories((memories) => {
      const memory = memories[String(tabId)] ?? EMPTY_MANGA_TAB_MEMORY
      memories[String(tabId)] = changeMangaTabMemory(memory, data)
    })
  })
  onMessage("fetchMangaImageBytes", async ({ data, sender }) => {
    try {
      const bytes = await fetchMangaImage(data, sender.tab)
      const { width, height } = readMangaImageInfo(bytes) ?? { width: 0, height: 0 }
      return { base64: bytesToBase64(bytes), width, height }
    } catch (error) {
      return toReadFailure(error)
    }
  })
  onMessage("recordMangaCanvases", ({ sender }) => recordTab(sender.tab?.id))
  onMessage("reportMangaBlocked", async ({ data, sender }) => {
    await captureMangaEventInBackground(
      { event: "manga_image_blocked", properties: { rule_id: data.ruleId, status: data.status } },
      sender.tab,
    )
  })
  onMessage("keepAdaptedMangaSite", async ({ data, sender }) => {
    // Nothing of a private window is kept.
    if (sender.tab?.incognito) return
    await keepAdaptedSite(data.shapes)
  })
  onMessage("forgetAdaptedMangaSite", ({ data }) => forgetAdaptedSite(data.shape))
  onMessage("reportMangaAdaptation", async ({ data }) => {
    await captureMangaEventInBackground({
      event: "manga_adaptation",
      properties: { result: data.result },
    })
    if (data.result !== "translated" || data.ruleId === null) return
    await captureMangaEventInBackground({
      event: "manga_rule_found_nothing",
      properties: { rule_id: data.ruleId },
    })
  })
  browser.tabs.onRemoved.addListener((tabId) => {
    void changeTabMemories((memories) => {
      delete memories[String(tabId)]
    })
  })
}
