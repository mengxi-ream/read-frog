import { storage } from "#imports"

/**
 * The server's last answer on whether the account may use manga translation, which the background
 * asks for (background/manga/access.ts). Kept over a restart and an update: the canvas recorder is
 * to be there before any page asks.
 */
export const MANGA_ACCESS_KEY = "local:mangaAccess" as const

/** That answer, for what can't wait for the background to start. */
export async function readLastMangaAccess(): Promise<boolean> {
  const last = await storage.getItem<{ allowed?: unknown }>(MANGA_ACCESS_KEY).catch(() => null)
  return last?.allowed === true
}
