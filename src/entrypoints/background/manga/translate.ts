import type {
  MangaPagePart,
  MangaQuotaExceededData,
  MangaTranslatePageInput,
} from "@/utils/manga/contract"
import type { MangaPageResult } from "@/utils/manga/protocol"
import { ORPCError } from "@orpc/client"
import {
  MANGA_ERROR_CODES,
  MangaPagePartSchema,
  MangaQuotaExceededDataSchema,
  MangaRateLimitedDataSchema,
} from "@/utils/manga/contract"
import { mangaOrpcClient } from "@/utils/manga/orpc"

/** A page the API takes longer than this over is given up on. */
const MANGA_STREAM_TIMEOUT_MS = 90_000

export type MangaCallFailure =
  | { code: "imageRequired" }
  | { code: "rateLimited"; retryAfterMs: number }
  | { code: "signedOut" }
  | { code: "restricted" }
  | { code: "quota"; data: MangaQuotaExceededData }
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
 * What an error from either procedure means here. Codes decide, never statuses: the allowance
 * and the token bucket both answer 429. A code this build doesn't know is a failed page.
 */
export function classifyMangaError(error: unknown): MangaCallFailure {
  if (error instanceof MangaCallError) return error.failure
  if (!(error instanceof ORPCError)) return { code: "failed" }
  switch (error.code) {
    case "UNAUTHORIZED":
      return { code: "signedOut" }
    case "BAD_REQUEST":
      return { code: "badRequest" }
    case MANGA_ERROR_CODES.betaRestricted:
      return { code: "restricted" }
    case MANGA_ERROR_CODES.imageRequired:
      return { code: "imageRequired" }
    case MANGA_ERROR_CODES.imageRejected:
      return { code: "rejected" }
    case MANGA_ERROR_CODES.quotaExceeded: {
      const data = MangaQuotaExceededDataSchema.safeParse(error.data)
      return data.success ? { code: "quota", data: data.data } : { code: "failed" }
    }
    case MANGA_ERROR_CODES.rateLimited: {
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

/**
 * Asks for a page and reads the answer: `erased` and `translated` in either order, then
 * `done`. The page is only answered at `done`; an error anywhere before it, or a stream that
 * ends without it, fails the page and charges nothing. Parts of a type this build doesn't
 * know are passed over.
 */
export async function requestMangaPage(
  input: MangaTranslatePageInput,
  signal: AbortSignal,
): Promise<MangaPageAnswer> {
  const timed = AbortSignal.any([signal, AbortSignal.timeout(MANGA_STREAM_TIMEOUT_MS)])
  let erased: Extract<MangaPagePart, { type: "erased" }> | undefined
  let translated: Extract<MangaPagePart, { type: "translated" }> | undefined
  try {
    const stream = await mangaOrpcClient.manga.translatePage(input, { signal: timed })
    for await (const raw of stream) {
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
  }
  throw new MangaCallError({ code: "failed" })
}
