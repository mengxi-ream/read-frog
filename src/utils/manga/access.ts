import { z } from "zod"
import { storage } from "#imports"

/** Kept over a restart and an update: the canvas recorder is to be there before any page asks. */
const ACCESS_KEY = "local:mangaAccess" as const

const mangaAccessSchema = z.object({
  allowed: z.boolean(),
  /** The session it was the answer for (`readApiSession`). */
  session: z.string().nullable(),
  askedAt: z.number(),
})

/**
 * The server's last answer to whether the account may use manga translation. The background asks
 * (background/manga/access.ts) and keeps the answer here, for every part of the extension.
 */
export type MangaAccess = z.infer<typeof mangaAccessSchema>

function parseAccess(stored: unknown): MangaAccess | null {
  const parsed = mangaAccessSchema.safeParse(stored)
  return parsed.success ? parsed.data : null
}

export async function readMangaAccess(): Promise<MangaAccess | null> {
  return parseAccess(await storage.getItem(ACCESS_KEY))
}

export async function storeMangaAccess(access: MangaAccess): Promise<void> {
  await storage.setItem(ACCESS_KEY, access)
}

/** Calls back with whether the account was let in last, now and with each answer after it. */
export function watchMangaAccess(listener: (allowed: boolean) => void): () => void {
  let heard = false
  const unwatch = storage.watch(ACCESS_KEY, (stored) => {
    heard = true
    listener(parseAccess(stored)?.allowed ?? false)
  })
  void readMangaAccess().then((access) => {
    // An answer that came while this was read is the newer one.
    if (!heard) listener(access?.allowed ?? false)
  })
  return unwatch
}
