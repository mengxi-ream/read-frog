import type {
  MangaPagePart,
  MangaTranslatePageInput,
  PublicAppErrorCode,
} from "@read-frog/api-contract"
import type { MangaPageResult } from "@/utils/manga/protocol"
import type { MangaQuotaExceededData } from "@/utils/manga/usage-schema"
import { ORPCError } from "@orpc/client"
import {
  HostedAiQuotaExhaustedDataSchema,
  MangaPagePartSchema,
  MangaRateLimitedDataSchema,
} from "@read-frog/api-contract"
import { mangaQuotaExceededDataSchema } from "@/utils/manga/usage-schema"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"

/** A page the API takes longer than this over is given up on, counted from when it has it. */
const MANGA_STREAM_TIMEOUT_MS = 90_000
/**
 * What gets through of one picture in a second at the least, on a slow line that others share:
 * on its way to the API, a picture has that much longer. `fetch` doesn't tell how much of it went.
 */
const SLOWEST_UPLOAD_BYTES_PER_S = 16_000

export type MangaCallFailure =
  | { code: "imageRequired" }
  | { code: "rateLimited"; retryAfterMs: number }
  | { code: "signedOut" }
  | { code: "restricted" }
  | { code: "quota"; data: MangaQuotaExceededData }
  /** The account's Built-in AI credit, which pays for translating the lettering, is spent. */
  | { code: "credit"; resetAt: string | null }
  | { code: "rejected" }
  /** The fingerprint and the bytes did not agree, or the input was otherwise refused. */
  | { code: "badRequest" }
  | { code: "failed" }

export class MangaCallError extends Error {
  constructor(readonly failure: MangaCallFailure) {
    super(`Manga call failed: ${failure.code}`)
    this.name = "MangaCallError"
  }
}

/**
 * What an error from either procedure means here. Codes decide, never statuses: the allowance,
 * the credit and the token bucket all answer 429. A code this build doesn't know is a failed
 * page.
 */
export function classifyMangaError(error: unknown): MangaCallFailure {
  if (error instanceof MangaCallError) return error.failure
  if (!(error instanceof ORPCError)) return { code: "failed" }
  // A case that isn't in the contract any more doesn't compile.
  switch (error.code as PublicAppErrorCode | "UNAUTHORIZED" | "BAD_REQUEST") {
    case "UNAUTHORIZED":
      return { code: "signedOut" }
    case "BAD_REQUEST":
      return { code: "badRequest" }
    case "MANGA_BETA_RESTRICTED":
      return { code: "restricted" }
    case "MANGA_IMAGE_REQUIRED":
      return { code: "imageRequired" }
    case "MANGA_IMAGE_REJECTED":
      return { code: "rejected" }
    case "MANGA_QUOTA_EXCEEDED": {
      const data = mangaQuotaExceededDataSchema.safeParse(error.data)
      return data.success ? { code: "quota", data: data.data } : { code: "failed" }
    }
    case "HOSTED_AI_QUOTA_EXHAUSTED": {
      const data = HostedAiQuotaExhaustedDataSchema.safeParse(error.data)
      return { code: "credit", resetAt: data.success ? data.data.resetAt : null }
    }
    case "MANGA_RATE_LIMITED": {
      const data = MangaRateLimitedDataSchema.safeParse(error.data)
      return { code: "rateLimited", retryAfterMs: data.success ? data.data.retryAfterMs : 5_000 }
    }
    default:
      return { code: "failed" }
  }
}

export interface MangaPageAnswer {
  result: MangaPageResult
  done: Extract<MangaPagePart, { type: "done" }>
}

/** The size of the files a request carries, in base64. */
function uploadSize({ page }: MangaTranslatePageInput): number {
  if (!page) return 0
  const files = page.kind === "image" ? [page.data] : page.sources
  return files.reduce((sum, file) => sum + file.length, 0)
}

/**
 * Asks for a page and reads the answer: `erased` and `translated` in either order, then
 * `done`. The page is only answered at `done`; an error anywhere before it, or a stream that
 * ends without it, fails the page, and takes nothing from the allowance. Parts of a type this
 * build doesn't know are passed over. `onTaken` is called, more than once, when the API has taken
 * the tokens, as far as the answer tells: as it begins for a request with the picture, all of
 * which the API then has, and at its first part for one without. That answer begins before the
 * API has looked for the page, and has no parts when it doesn't know it.
 */
export async function requestMangaPage(
  input: MangaTranslatePageInput,
  signal: AbortSignal,
  onTaken: () => void,
): Promise<MangaPageAnswer> {
  const tooLong = new AbortController()
  const giveUpIn = (ms: number) => setTimeout(() => tooLong.abort(), ms)
  const uploadMs = (uploadSize(input) / SLOWEST_UPLOAD_BYTES_PER_S) * 1000
  let timer = giveUpIn(uploadMs + MANGA_STREAM_TIMEOUT_MS)
  let erased: Extract<MangaPagePart, { type: "erased" }> | undefined
  let translated: Extract<MangaPagePart, { type: "translated" }> | undefined
  try {
    const stream = await backgroundOrpcClient.manga.translatePage(input, {
      signal: AbortSignal.any([signal, tooLong.signal]),
    })
    clearTimeout(timer)
    timer = giveUpIn(MANGA_STREAM_TIMEOUT_MS)
    if (input.page) onTaken()
    for await (const raw of stream) {
      onTaken()
      const part = MangaPagePartSchema.safeParse(raw)
      if (!part.success) continue
      if (part.data.type === "erased") erased = part.data
      else if (part.data.type === "translated") translated = part.data
      else if (erased && translated) {
        return {
          result: {
            width: erased.width,
            height: erased.height,
            patches: erased.patches,
            blocks: translated.blocks,
          },
          done: part.data,
        }
      } else {
        break
      }
    }
  } catch (error) {
    if (signal.aborted) throw error
    throw new MangaCallError(classifyMangaError(error))
  } finally {
    clearTimeout(timer)
  }
  throw new MangaCallError({ code: "failed" })
}
