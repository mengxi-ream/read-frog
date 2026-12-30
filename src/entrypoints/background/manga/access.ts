import { GATED_FEATURES } from "@read-frog/definitions"
import { z } from "zod"
import { storage } from "#imports"
import { mayBeSignedIn, readApiSession } from "@/utils/auth/api-session"
import { createLogger } from "@/utils/logging/logger"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { classifyMangaError } from "./translate"

const log = createLogger("background/manga/access")

/** Every page of a manga site asks, so the server's answer is kept a while; a new session asks again. */
const ALLOWED_TTL_MS = 60 * 60_000
/** A refusal, for less: someone let in since would find no button, whatever they reload. */
const REFUSED_TTL_MS = 5 * 60_000
/** Kept over a restart and an update: the canvas recorder is to be there before any page asks. */
const ACCESS_KEY = "local:mangaAccess" as const
/**
 * How long the API may take over a question about the account. The button, and a click on it, wait
 * for the answer: one that never comes counts as an API that can't be reached.
 */
export const ACCOUNT_TIMEOUT_MS = 10_000

const accessSchema = z.object({
  allowed: z.boolean(),
  /** The session it was the answer for (`readApiSession`). */
  session: z.string().nullable(),
  askedAt: z.number(),
})

type Access = z.infer<typeof accessSchema>

function parseAccess(stored: unknown): Access | null {
  const parsed = accessSchema.safeParse(stored)
  return parsed.success ? parsed.data : null
}

async function lastAccess(): Promise<Access | null> {
  return parseAccess(await storage.getItem(ACCESS_KEY))
}

export async function keepMangaAccess(allowed: boolean, session: string | null) {
  const access: Access = { allowed, session, askedAt: Date.now() }
  await storage.setItem(ACCESS_KEY, access).catch(() => {})
}

/** The server turned the account away as it asked for something else: that is its answer now. */
export async function keepMangaRefusal() {
  await keepMangaAccess(false, await readApiSession())
}

/**
 * Whether the server lets the account use manga translation: only then does anything of it show.
 * Where there is no asking, the reader being signed out or the API out of reach, the last answer
 * in this browser stands. So a reader whose session ended keeps the button, which asks them to log
 * in, and one the server never let in sees nothing.
 */
export async function getMangaAccess(fresh = false): Promise<boolean> {
  const last = await lastAccess()
  if (!(await mayBeSignedIn())) return last?.allowed ?? false
  const session = await readApiSession()
  if (last && !fresh && last.session === session) {
    const ttl = last.allowed ? ALLOWED_TTL_MS : REFUSED_TTL_MS
    if (Date.now() - last.askedAt < ttl) return last.allowed
  }
  try {
    const { allowed } = await backgroundOrpcClient.featureAccess.status(
      { featureKey: GATED_FEATURES.manga },
      { signal: AbortSignal.timeout(ACCOUNT_TIMEOUT_MS) },
    )
    await keepMangaAccess(allowed, session)
    return allowed
  } catch (error) {
    // The last one by now: another tab may have had its answer while this one waited.
    const allowed = (await lastAccess())?.allowed ?? false
    // The session ended, which its cookie doesn't tell.
    if (classifyMangaError(error).code === "signedOut") await keepMangaAccess(allowed, session)
    else log.warn("Manga access check failed", { error })
    return allowed
  }
}

/** Calls back with the server's last answer now, and with each one after it. */
export function watchMangaAccess(listener: (allowed: boolean) => void) {
  const tell = (stored: unknown) => listener(parseAccess(stored)?.allowed ?? false)
  void storage.getItem(ACCESS_KEY).then(tell)
  storage.watch(ACCESS_KEY, tell)
}
