import type { Browser } from "#imports"
import type {
  ImageTranslationInput,
  ImageTranslationResult,
} from "@/utils/image-translation/contract"
import type {
  ImageTranslationFailure,
  ImageTranslationPortRequest,
} from "@/utils/image-translation/protocol"
import { ORPCError } from "@orpc/client"
import {
  ImageTranslationPartSchema,
  ImageTranslationPlanRequiredDataSchema,
} from "@/utils/image-translation/contract"
import { createLogger } from "@/utils/logging/logger"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { toReadFailure } from "../manga"
import { keepMangaRefusal } from "../manga/access"
import { MangaSkippedPageError, preparePicture } from "../manga/page-source"
import { classifyMangaError, SLOWEST_UPLOAD_BYTES_PER_S } from "../manga/translate"

const log = createLogger("background/image-translation")

/** How long the API may take over a picture once it has it. Drawing one again takes longer. */
const TIMEOUT_MS = { standard: 90_000, advanced: 120_000 } as const
/** A file up to this size goes at once: asking first whether it is known would take as long. */
const SEND_AT_ONCE_BYTES = 256 * 1024
/** The API may have no room for a picture for this long, before the reader is told. */
const MAX_BUSY_WAIT_MS = 30_000

type CallFailure =
  | ImageTranslationFailure
  | { kind: "imageRequired" }
  | { kind: "rateLimited"; retryAfterMs: number }

class ImageCallError extends Error {
  constructor(readonly failure: CallFailure) {
    super(`Picture translation failed: ${failure.kind}`)
    this.name = "ImageCallError"
  }
}

/** The procedure as `contract.ts` has it: a copy of the package's own, still to be replaced by it. */
interface ImageTranslationClient {
  imageTranslation: {
    translate: (
      input: ImageTranslationInput,
      options: { signal: AbortSignal },
    ) => Promise<AsyncIterable<unknown>>
  }
}

function classifyError(error: unknown): CallFailure {
  if (error instanceof ORPCError) {
    if (error.code === "IMAGE_TRANSLATION_REFUSED") return { kind: "refused" }
    if (error.code === "IMAGE_TRANSLATION_PLAN_REQUIRED") {
      const data = ImageTranslationPlanRequiredDataSchema.safeParse(error.data)
      return data.success
        ? { kind: "plan", requiredPlan: data.data.requiredPlan }
        : { kind: "failed" }
    }
  }
  const failure = classifyMangaError(error)
  switch (failure.code) {
    case "signedOut":
    case "restricted":
    case "imageRequired":
      return { kind: failure.code }
    case "quota":
      return { kind: "quota", data: failure.data }
    case "credit":
      return { kind: "credit", resetAt: failure.resetAt }
    case "rejected":
      return { kind: "unsupported" }
    case "rateLimited":
      return { kind: "rateLimited", retryAfterMs: failure.retryAfterMs }
    default:
      return { kind: "failed" }
  }
}

/** Asks for one translation, which counts only once the stream says `done`. */
async function ask(
  input: ImageTranslationInput,
  signal: AbortSignal,
): Promise<ImageTranslationResult> {
  const tooLong = new AbortController()
  const giveUpIn = (ms: number) => setTimeout(() => tooLong.abort(), ms)
  const uploadMs = ((input.image?.length ?? 0) / SLOWEST_UPLOAD_BYTES_PER_S) * 1000
  let timer = giveUpIn(uploadMs + TIMEOUT_MS[input.kind])
  try {
    const client = backgroundOrpcClient as unknown as ImageTranslationClient
    const stream = await client.imageTranslation.translate(input, {
      signal: AbortSignal.any([signal, tooLong.signal]),
    })
    clearTimeout(timer)
    timer = giveUpIn(TIMEOUT_MS[input.kind])
    let result: ImageTranslationResult | undefined
    for await (const raw of stream) {
      const part = ImageTranslationPartSchema.safeParse(raw)
      if (!part.success) continue
      if (part.data.type !== "done") result = part.data
      else if (result) return result
      else break
    }
  } catch (error) {
    if (signal.aborted) throw error
    throw new ImageCallError(tooLong.signal.aborted ? { kind: "timeout" } : classifyError(error))
  } finally {
    clearTimeout(timer)
  }
  throw new ImageCallError({ kind: "failed" })
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener("abort", stop, { once: true })
  })
}

/**
 * One picture's translation, from its file to the API's answer. A large file is asked for by its
 * fingerprint first, and goes only when the API doesn't know it. Throws only once `signal` is
 * aborted.
 */
export async function translatePicture(
  request: Extract<ImageTranslationPortRequest, { type: "translate" }>,
  signal: AbortSignal,
  tab?: Browser.tabs.Tab,
): Promise<
  { result: ImageTranslationResult; isSeeThrough: boolean } | { failure: ImageTranslationFailure }
> {
  const { kind, source, behind, targetLanguage } = request
  let prepared
  try {
    prepared = await preparePicture(source, behind, signal, tab)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof MangaSkippedPageError) return { failure: { kind: "unsupported" } }
    return { failure: { kind: "unreadable", ...toReadFailure(error) } }
  }
  signal.throwIfAborted()

  const { fingerprint, page, isSeeThrough } = prepared
  const asked = { kind, fingerprint, targetLanguage }
  // Base64 takes four characters for three bytes.
  let withImage = (page.data.length * 3) / 4 <= SEND_AT_ONCE_BYTES
  let deadline: number | null = null
  for (;;) {
    try {
      const result = await ask(withImage ? { ...asked, image: page.data } : asked, signal)
      return { result, isSeeThrough }
    } catch (error) {
      if (!(error instanceof ImageCallError)) throw error
      const { failure } = error
      if (failure.kind === "imageRequired") {
        if (withImage) return { failure: { kind: "failed" } }
        withImage = true
        continue
      }
      if (failure.kind === "rateLimited") {
        deadline ??= Date.now() + MAX_BUSY_WAIT_MS
        if (Date.now() + failure.retryAfterMs > deadline) return { failure: { kind: "busy" } }
        await wait(failure.retryAfterMs, signal)
        continue
      }
      if (failure.kind === "restricted") await keepMangaRefusal()
      if (failure.kind === "failed") log.warn("A picture failed", { kind, fingerprint })
      return { failure }
    }
  }
}
