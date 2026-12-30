import type { BillingPaymentDue } from "@read-frog/api-contract"
import { billingPaymentDueSchema } from "@read-frog/api-contract"
import { z } from "zod"
import { storage } from "#imports"

const LAST_KEY = "local:paymentDueLast" as const
const DISMISSED_KEY = "local:paymentDueDismissed" as const

/** A failed renewal and the account it belongs to. */
export type AccountPaymentDue = BillingPaymentDue & { userId: string }

const lastSchema = billingPaymentDueSchema.extend({ userId: z.string() })
/** By user id, the deadline whose notice that account closed. */
const dismissedSchema = z.record(z.string(), z.string())

export interface SavedPaymentDue {
  /** The renewal to show while billing loads; null when none is known to be due. */
  last: AccountPaymentDue | null
  dismissed: Record<string, string>
}

async function readDismissed(): Promise<Record<string, string>> {
  return dismissedSchema.safeParse(await storage.getItem(DISMISSED_KEY)).data ?? {}
}

export async function readSavedPaymentDue(): Promise<SavedPaymentDue> {
  const [stored, dismissed] = await Promise.all([storage.getItem(LAST_KEY), readDismissed()])
  const last = lastSchema.safeParse(stored).data
  return { last: last && last.dueBy.getTime() > Date.now() ? last : null, dismissed }
}

export async function saveLastPaymentDue(last: AccountPaymentDue | null): Promise<void> {
  // Chrome's storage keeps JSON only, where a Date becomes an empty object.
  await storage.setItem(LAST_KEY, last && { ...last, dueBy: last.dueBy.toISOString() })
}

export async function dismissPaymentDue({ userId, dueBy }: AccountPaymentDue): Promise<void> {
  await storage.setItem(DISMISSED_KEY, {
    ...(await readDismissed()),
    [userId]: dueBy.toISOString(),
  })
}

export function isPaymentDueDismissed(
  { userId, dueBy }: AccountPaymentDue,
  dismissed: SavedPaymentDue["dismissed"],
): boolean {
  return dismissed[userId] === dueBy.toISOString()
}
