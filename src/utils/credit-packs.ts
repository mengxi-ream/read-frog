import type { CreditPackId } from "@read-frog/api-contract"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { CREDIT_PACKS } from "@read-frog/api-contract"
import { getUiLocale } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { orpcClient } from "@/utils/orpc/client"

const log = createLogger("credit-packs")

/** As long as the plan read beside it (`getBuiltInAiUpgradePlan`), for the same reasons. */
const OFFERS_TTL_MS = 60_000

let cachedOffers: { buyable: ReadonlySet<CreditPackId>; readAt: number } | null = null
let inflightOffers: Promise<ReadonlySet<CreditPackId>> | null = null

function readBuyablePacks(): Promise<ReadonlySet<CreditPackId>> {
  if (cachedOffers && Date.now() - cachedOffers.readAt < OFFERS_TTL_MS) {
    return Promise.resolve(cachedOffers.buyable)
  }

  inflightOffers ??= (async () => {
    let buyable: ReadonlySet<CreditPackId>
    try {
      const { packs } = await orpcClient.billing.listCreditPacks()
      buyable = new Set(packs.filter((pack) => pack.buyable).map((pack) => pack.id))
    } catch (error) {
      log.warn("Could not read which credit packs the account may buy", { error })
      buyable = new Set()
    }
    cachedOffers = { buyable, readAt: Date.now() }
    inflightOffers = null
    return buyable
  })()
  return inflightOffers
}

/**
 * Whether the account may buy this credit pack now: the server says no to a trial, an unpaid
 * renewal, a plan below the pack's, or a pack it doesn't sell. A list it can't read counts as
 * no, so no one is sent to a page that only says they can't buy.
 *
 * Kept for a minute and shared by everyone in this context who asks meanwhile, like the plan.
 */
export async function canBuyCreditPack(pack: CreditPackId): Promise<boolean> {
  return (await readBuyablePacks()).has(pack)
}

/** Tests only: forget the packs read so far. */
export function resetCreditPackOffersCache(): void {
  cachedOffers = null
  inflightOffers = null
}

/**
 * About how many tokens one AI credit pack adds, as the website writes it: compact, such as
 * "22M" or "2200万".
 */
export function formatCreditPackTokens(locale: SupportedUiLocale = getUiLocale()): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(
    CREDIT_PACKS.aiCredit.unit.estimatedTokens,
  )
}
