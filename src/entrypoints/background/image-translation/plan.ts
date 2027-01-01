import type { ImageTranslationPlan } from "@/utils/image-translation/protocol"
import { z } from "zod"
import { storage } from "#imports"
import { mayBeSignedIn, readApiSession } from "@/utils/auth/api-session"
import { IMAGE_TRANSLATION_PLAN_TTL_MS } from "@/utils/image-translation/protocol"
import { fetchMangaUsage } from "../manga"

const PLAN_KEY = "session:imageTranslationPlan" as const

const keptPlanSchema = z.object({
  plan: z.enum(["free", "pro", "ultra"]).nullable(),
  askedAt: z.number(),
  /** The session it was the answer for (`readApiSession`). */
  session: z.string().nullable(),
})

export async function forgetPlan(): Promise<void> {
  await storage.removeItem(PLAN_KEY)
}

/** The account's plan, asked of the server once in a while; null where it can't be told. */
export async function getPlan(fresh = false): Promise<ImageTranslationPlan | null> {
  if (!(await mayBeSignedIn())) return { plan: null, askedAt: Date.now() }
  const session = await readApiSession()
  if (!fresh) {
    const kept = keptPlanSchema.safeParse(await storage.getItem(PLAN_KEY)).data
    if (kept?.session === session && Date.now() - kept.askedAt < IMAGE_TRANSLATION_PLAN_TTL_MS) {
      return { plan: kept.plan, askedAt: kept.askedAt }
    }
  }
  const answer = await fetchMangaUsage()
  if (answer.kind !== "ok" && answer.kind !== "signedOut") return null
  const plan = answer.kind === "ok" ? answer.usage.plan : null
  const askedAt = Date.now()
  await storage.setItem(PLAN_KEY, { plan, askedAt, session })
  return { plan, askedAt }
}
