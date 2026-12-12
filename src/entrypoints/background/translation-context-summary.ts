import type { ProviderRequestRouting } from "@/types/hosted-request"
import type { PromptableProviderRef } from "@/utils/providers/provider-ref"
import type { RequestQueue } from "@/utils/request/request-queue"
import { generateArticleSummary } from "@/utils/content/summary"
import { cleanText } from "@/utils/content/utils"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { db } from "@/utils/db/dexie/db"
import { Sha256Hex } from "@/utils/hash"
import { logFirstBuiltInAiRetry } from "@/utils/hosted-ai/retry-log"
import { validateProviderHostedFeature } from "@/utils/hosted-ai/routing"
import { createLogger } from "@/utils/logging/logger"
import { getProviderCacheIdentity } from "@/utils/providers/provider-ref"
import { generateTextForProviderRef } from "./background-stream"

const log = createLogger("background/translation-context-summary")

/**
 * Cached summaries used as context by webpage and subtitle translation.
 * The caller supplies its feature queue and cache identity.
 */
export async function getOrGenerateTranslationContextSummary(
  args: ProviderRequestRouting<PromptableProviderRef> & {
    title: string
    textContent: string
    cacheKeyParts: string[]
    requestQueue: RequestQueue
  },
): Promise<string | null> {
  const { title, textContent, providerRef, hostedFeature, cacheKeyParts, requestQueue } = args
  validateProviderHostedFeature(providerRef, hostedFeature)
  const routing: ProviderRequestRouting<PromptableProviderRef> =
    args.hostedFeature === undefined
      ? { providerRef: args.providerRef }
      : { providerRef: args.providerRef, hostedFeature: args.hostedFeature }
  const preparedText = cleanText(textContent)
  if (!preparedText) {
    return null
  }

  const cacheKey = Sha256Hex(...cacheKeyParts, getProviderCacheIdentity(providerRef))

  const cached = await db.articleSummaryCache.get(cacheKey)
  if (cached) {
    log.debug("Using cached summary")
    return cached.summary
  }

  // Stable for this queue task, mirroring the translation batches: automatic
  // RequestQueue retries must reuse the idempotency key because the first
  // hosted response may have been lost after billing.
  const hostedRequestId = providerRef.kind === "system" ? getRandomUUID() : undefined

  const thunk = async (signal?: AbortSignal) => {
    const cachedAgain = await db.articleSummaryCache.get(cacheKey)
    if (cachedAgain) {
      return cachedAgain.summary
    }

    const summary = await generateArticleSummary(title, textContent, routing, {
      signal,
      generate: (payload, runOptions) =>
        generateTextForProviderRef({ ...payload, requestId: hostedRequestId }, runOptions),
    })
    if (!summary) {
      return ""
    }

    await db.articleSummaryCache.put({
      key: cacheKey,
      summary,
      createdAt: new Date(),
    })

    log.debug("Generated and cached new summary")
    return summary
  }

  try {
    const summary = await requestQueue.enqueue(thunk, Date.now(), cacheKey, undefined, {
      onRetry: logFirstBuiltInAiRetry(log, hostedRequestId),
    })
    return summary || null
  } catch (error) {
    log.warn("Failed to get/generate summary", { error })
    return null
  }
}
