import { MangaQuotaExceededDataSchema, MangaUsageSchema } from "@read-frog/api-contract"
import { z } from "zod"

/*
 * The published contract (0.60.0) doesn't have `pools` yet, and its schemas drop it from an answer.
 * Once a version with it is out, this file goes, and its imports turn to the contract's own.
 */

const mangaUsagePoolSchema = z.object({
  /** The same for a pool as long as it lasts. */
  id: z.string(),
  /**
   * `plan`: the plan's own pages. `grant`: pages the account was given. Any other parses too, or
   * an answer with a source added later would be no answer at all.
   */
  source: z.string(),
  limitPages: z.int().min(0),
  usedPages: z.int().min(0),
  remainingPages: z.int().min(0),
  /** When the plan's pages come back; null for Free's, which don't, and for given pages. */
  resetAt: z.iso.datetime().nullable(),
  /** When given pages are gone; null for the plan's. */
  expiresAt: z.iso.datetime().nullable(),
})

/**
 * Every pool pages can be taken from now, in the order they are; the page counts beside it are
 * their totals. A server that predates pools sends none, and the plan's own counts.
 */
const pools = z.array(mangaUsagePoolSchema).optional()

export const mangaUsageSchema = MangaUsageSchema.extend({ pools })
export const mangaQuotaExceededDataSchema = MangaQuotaExceededDataSchema.extend({ pools })

export type MangaUsagePool = z.infer<typeof mangaUsagePoolSchema>
export type MangaUsage = z.infer<typeof mangaUsageSchema>
export type MangaQuotaExceededData = z.infer<typeof mangaQuotaExceededDataSchema>
