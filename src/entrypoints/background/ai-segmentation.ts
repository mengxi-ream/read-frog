import type { PromptableProviderRef } from "@/utils/providers/provider-ref"
import type { WordCut } from "@/utils/subtitles/processor/segmentation-answer"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { db } from "@/utils/db/dexie/db"
import { Sha256Hex } from "@/utils/hash"
import { createLogger } from "@/utils/logging/logger"
import { getSubtitlesSegmentationPrompt } from "@/utils/prompts/subtitles-segmentation"
import {
  canProviderRefGenerateText,
  getProviderCacheIdentity,
} from "@/utils/providers/provider-ref"
import { readSegmentationAnswer } from "@/utils/subtitles/processor/segmentation-answer"
import { generateTextForProviderRef } from "./background-stream"

const log = createLogger("background/ai-segmentation")

const THINK_TAG_RE = /<\/think>([\s\S]*)/

/** Part of the cache key: the answers of an older prompt are written another way. */
const ANSWER_FORMAT = "sentence-lines-v1"
/** An answer that cannot be used is rare, and the next one is nearly always good. */
const MAX_ATTEMPTS = 2

interface AiSegmentSubtitlesData {
  /** The words in order, each with the spaces after it. */
  words: string[]
  providerRef: PromptableProviderRef
}

function cleanAnswer(text: string): string {
  const [, afterThink = text] = text.match(THINK_TAG_RE) ?? []
  return afterThink.trim()
}

/** Asks the AI where the sentences of these words end, and where a long one may be broken. */
export async function runAiSegmentSubtitles({
  words,
  providerRef,
}: AiSegmentSubtitlesData): Promise<WordCut[]> {
  // The payload type forces senders to narrow, but the wire is a trust
  // boundary (a pre-update content script can send a translate-only ref).
  // Refuse before the cache reads: the ref could only throw deeper anyway,
  // after a doomed generation attempt.
  if (!canProviderRefGenerateText(providerRef)) {
    throw new Error(`Provider cannot generate text; AI segmentation needs a promptable model`)
  }

  const captions = words.join("").trim()
  const cacheKey = Sha256Hex(
    ANSWER_FORMAT,
    Sha256Hex(captions),
    getProviderCacheIdentity(providerRef),
  )
  const cached = await db.aiSegmentationCache.get(cacheKey)
  const cachedCuts = cached && readSegmentationAnswer(words, cached.result)
  if (cachedCuts) {
    log.debug("AI subtitle segmentation cache hit")
    return cachedCuts
  }

  const { systemPrompt, prompt, diagnostics } = getSubtitlesSegmentationPrompt(captions)

  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const answer = cleanAnswer(
        await generateTextForProviderRef({
          providerRef,
          // Its own route, not videoSubtitles: segmentation writes the words again
          // and needs the wider output budget that route reserves.
          hostedFeature: "videoSubtitlesSegmentation",
          // One block: the system prompt never changes, so a BYOK Claude request
          // caches it for the video's next stretch (see `InstructionBlocks`).
          instructions: [systemPrompt],
          prompt,
          requestId: getRandomUUID(),
          builtInAiDiagnostics: {
            ...diagnostics,
            meta: { v: 1, task: "segmentation", cues: words.length },
          },
        }),
      )
      const cuts = readSegmentationAnswer(words, answer)
      if (cuts) {
        await db.aiSegmentationCache.put({
          key: cacheKey,
          result: answer,
          createdAt: new Date(),
        })
        log.debug("AI subtitle segmentation completed")
        return cuts
      }
    }
    throw new Error("AI segmentation did not return the captions in sentences")
  } catch (error) {
    log.error("AI subtitle segmentation failed", { error })
    throw error
  }
}
