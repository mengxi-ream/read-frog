// TEMPORARY: a copy of the manga contract (v1.2, 2026-12-21) the API is built against, until
// `@read-frog/api-contract` publishes it (read-frog-monorepo #1237). Once it does, import these
// from the package, call `backgroundOrpcClient.manga`, and delete this file and ./orpc.ts.
// Keep it the same as the agreed contract: the wire format changes only through the coordinator.
import { eventIterator, oc } from "@orpc/contract"
import { z } from "zod"

/** The most bytes of image one request may carry, before base64: one image, or all of a canvas page's source images together. */
export const MANGA_MAX_IMAGE_BYTES = 4 * 1024 * 1024
/** The longest side of a page, in pixels. */
export const MANGA_MAX_SIDE_PX = 16_384
/** The most pixels a page may have (width × height): decoding more than this takes hundreds of MB. */
export const MANGA_MAX_PIXELS = 40_000_000
export const MANGA_MAX_CANVAS_SOURCES = 4
export const MANGA_MAX_CANVAS_DRAWS = 512
/** A long strip counts one page for every `width × 3` of height. */
export const MANGA_PAGE_ASPECT = 3
/** The token bucket's defaults; `usage.rate` carries the values in force. */
export const MANGA_RATE_BURST = 4
export const MANGA_RATE_REFILL_MS = 5000

/** The pages an image of this size counts as, for the allowance and for the token bucket. */
export function mangaPageCount(width: number, height: number): number {
  return Math.max(1, Math.ceil(height / (width * MANGA_PAGE_ASPECT)))
}

const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/)
const base64Schema = z.string().min(1)
const pixelSchema = z.int().min(0).max(MANGA_MAX_SIDE_PX)
const sizeSchema = z.int().min(1).max(MANGA_MAX_SIDE_PX)

/** One `drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh)` the site's reader made, in the order it made them. */
export const MangaCanvasDrawSchema = z.strictObject({
  source: z
    .int()
    .min(0)
    .max(MANGA_MAX_CANVAS_SOURCES - 1),
  sx: pixelSchema,
  sy: pixelSchema,
  sw: sizeSchema,
  sh: sizeSchema,
  dx: pixelSchema,
  dy: pixelSchema,
  dw: sizeSchema,
  dh: sizeSchema,
})
export type MangaCanvasDraw = z.infer<typeof MangaCanvasDrawSchema>

export const MangaPageSourceSchema = z.discriminatedUnion("kind", [
  /** An image file's bytes exactly as the site served them, base64. */
  z.strictObject({ kind: z.literal("image"), data: base64Schema }),
  /** A page the site's reader assembles on a canvas: its source files as served, and how it drew them. */
  z.strictObject({
    kind: z.literal("canvas"),
    width: sizeSchema,
    height: sizeSchema,
    sources: z.array(base64Schema).min(1).max(MANGA_MAX_CANVAS_SOURCES),
    draws: z.array(MangaCanvasDrawSchema).min(1).max(MANGA_MAX_CANVAS_DRAWS),
  }),
])
export type MangaPageSource = z.infer<typeof MangaPageSourceSchema>

/**
 * What a canvas page's fingerprint is the SHA-256 of (as UTF-8). `sourceHashes`
 * are the lowercase hex SHA-256 of each source file's bytes, in `sources` order.
 */
export function mangaCanvasFingerprintInput(
  width: number,
  height: number,
  sourceHashes: readonly string[],
  draws: readonly MangaCanvasDraw[],
): string {
  const drawn = draws
    .map((d) => [d.source, d.sx, d.sy, d.sw, d.sh, d.dx, d.dy, d.dw, d.dh].join(","))
    .join(";")
  return `rf-manga-canvas-v1\n${width}x${height}\n${sourceHashes.join(",")}\n${drawn}`
}

export const MangaTranslatePageInputSchema = z.strictObject({
  /**
   * Lowercase hex SHA-256: of the file's bytes for an image, of
   * `mangaCanvasFingerprintInput(...)` for a canvas page. The server works it
   * out again from `page` and refuses a request whose two differ.
   */
  fingerprint: sha256HexSchema,
  /**
   * The reader's target language: the BCP 47 tag the extension's config holds
   * (`LanguageTag` of @read-frog/definitions, such as "zh-Hans", "ja", "pt-BR").
   * The pattern is PDF translation's: letters, digits and hyphens only, since
   * the server puts the language's name into the model's instructions.
   */
  targetLanguage: z
    .string()
    .min(2)
    .max(40)
    .regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i),
  /** Left out to ask whether the page is already known: see MANGA_IMAGE_REQUIRED. */
  page: MangaPageSourceSchema.optional(),
})
export type MangaTranslatePageInput = z.infer<typeof MangaTranslatePageInputSchema>

/** x0, y0, x1, y1 in the page's own pixels, from its top left. */
const boxSchema = z.tuple([z.number(), z.number(), z.number(), z.number()])
export type MangaBox = z.infer<typeof boxSchema>

/** Not strict, like every object below: an installed extension must not fail on a field added later. */
export const MangaUsageSchema = z.object({
  plan: z.enum(["free", "pro", "ultra"]),
  limitPages: z.int().min(0),
  usedPages: z.int().min(0),
  remainingPages: z.int().min(0),
  /** When the allowance comes back; null for one that does not renew (the free plan's). */
  resetAt: z.iso.datetime().nullable(),
  rate: z.object({ burst: z.int().min(1), refillMs: z.int().min(1) }),
})
export type MangaUsage = z.infer<typeof MangaUsageSchema>

/** A rectangle of the page with its lettering erased, to draw over the original at (x, y). It may have transparent pixels. */
export const MangaPatchSchema = z.object({
  x: z.int().min(0),
  y: z.int().min(0),
  width: z.int().min(1),
  height: z.int().min(1),
  mediaType: z.enum(["image/webp", "image/png", "image/jpeg"]),
  data: base64Schema,
  /** The blocks whose lettering this patch erases. Draw it only if every one of them has a translation. */
  blockIds: z.array(z.int().min(0)),
})
export type MangaPatch = z.infer<typeof MangaPatchSchema>

export const MangaBlockSchema = z.object({
  id: z.int().min(0),
  /** The area the original lettering took. */
  box: boxSchema,
  /** Degrees the lettering is turned, clockwise; 0 is upright. */
  angle: z.number(),
  /** Whether the original was set in vertical columns. */
  vertical: z.boolean(),
  /** How many lines (or columns) the original had. */
  lineCount: z.int().min(1),
  /** The speech bubble the block sits in, when one was found. Two blocks of one bubble carry the same box. */
  bubble: boxSchema.nullable(),
  textColor: z.enum(["black", "white"]),
  /** Whether the text needs an outline in the opposite colour to be readable over what is behind it. */
  outline: z.boolean(),
  /** The translation; null when none could be made, and then the original lettering stays. */
  text: z.string().nullable(),
})
export type MangaBlock = z.infer<typeof MangaBlockSchema>

export const MangaPagePartSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("erased"),
    /** The page's size as the server decoded it; every box and patch is in these pixels. */
    width: z.int().min(1),
    height: z.int().min(1),
    patches: z.array(MangaPatchSchema),
  }),
  z.object({ type: z.literal("translated"), blocks: z.array(MangaBlockSchema) }),
  z.object({
    type: z.literal("done"),
    /** What the page counts as (`mangaPageCount`). */
    pages: z.int().min(1),
    /** What this answer took from the allowance: 0 or `pages`. */
    charged: z.int().min(0),
    /** Whether the answer came from the cache. */
    cached: z.boolean(),
    usage: MangaUsageSchema,
  }),
])
export type MangaPagePart = z.infer<typeof MangaPagePartSchema>

export const MangaQuotaExceededDataSchema = z.object({
  plan: z.enum(["free", "pro", "ultra"]),
  limitPages: z.int().min(0),
  remainingPages: z.int().min(0),
  /** What the refused page counts as. */
  pages: z.int().min(1),
  resetAt: z.iso.datetime().nullable(),
})
export type MangaQuotaExceededData = z.infer<typeof MangaQuotaExceededDataSchema>
export const MangaRateLimitedDataSchema = z.object({ retryAfterMs: z.int().min(0) })
export const MangaImageRejectedDataSchema = z.object({
  reason: z.enum(["too_large", "dimensions", "undecodable"]),
})

/** The error codes the two procedures answer with, besides oRPC's own (UNAUTHORIZED, BAD_REQUEST). */
export const MANGA_ERROR_CODES = {
  betaRestricted: "MANGA_BETA_RESTRICTED",
  imageRequired: "MANGA_IMAGE_REQUIRED",
  imageRejected: "MANGA_IMAGE_REJECTED",
  quotaExceeded: "MANGA_QUOTA_EXCEEDED",
  rateLimited: "MANGA_RATE_LIMITED",
  unavailable: "MANGA_UNAVAILABLE",
} as const

export const mangaContract = {
  usage: oc
    .route({
      method: "GET",
      path: "/manga/usage",
      summary: "Get the caller's manga page allowance",
      tags: ["Manga"],
    })
    .input(z.object({}))
    .output(MangaUsageSchema),
  translatePage: oc
    .route({
      method: "POST",
      path: "/manga/pages/translate",
      summary: "Translate one manga page",
      tags: ["Manga"],
    })
    .input(MangaTranslatePageInputSchema)
    .output(eventIterator(MangaPagePartSchema)),
}
