import type { EdgeTTSErrorCode } from "@/types/edge-tts"
import type { TTSSynthesizeRequest, TTSSynthesizeResponse } from "@/types/tts-synthesize"
import type { EdgeTTSRequestParams } from "@/utils/server/edge-tts/types"
import { SPEECH_TEXT_MAX_LENGTH, speechVoiceNameSchema } from "@read-frog/api-contract"
import { createLogger } from "@/utils/logging/logger"
import { isORPCPublicAppError } from "@/utils/notebase/errors"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { synthesizeEdgeTTS } from "@/utils/server/edge-tts/api"
import { splitTextByUtf8Bytes } from "@/utils/server/edge-tts/chunk"
import { concatArrayBuffers } from "@/utils/server/edge-tts/synthesize"

const log = createLogger("background/tts-synthesize")

// The text itself is at fault: the Read Frog voice would refuse it as well.
const TEXT_ERROR_CODES: ReadonlySet<EdgeTTSErrorCode> = new Set(["INVALID_TEXT", "TEXT_TOO_LONG"])

// Both read MP3 at 24 kHz, 48 kbit/s mono, so pieces join like Edge TTS chunks.
const SPEECH_AUDIO_CONTENT_TYPE = "audio/mpeg"

/**
 * Only a paid answer is kept: a free or signed-out one is asked again next
 * time, so an upgrade or a sign-in counts at once. The speech API checks the
 * session itself, so a kept answer that went stale costs nothing.
 */
const PAID_PLAN_TTL_MS = 60_000

let paidPlanReadAt: number | null = null
let paidPlanInflight: Promise<boolean> | null = null

async function readIsPaidPlan(): Promise<boolean> {
  try {
    const { plan } = await backgroundOrpcClient.billing.status()
    return plan === "pro" || plan === "ultra"
  } catch (error) {
    // Signed out answers 401; either way there is no plan to go on.
    log.debug("Could not read the plan", { error })
    return false
  }
}

function isOnPaidPlan(): Promise<boolean> {
  if (paidPlanReadAt !== null && Date.now() - paidPlanReadAt < PAID_PLAN_TTL_MS) {
    return Promise.resolve(true)
  }
  paidPlanInflight ??= readIsPaidPlan()
    .then((paid) => {
      if (paid) paidPlanReadAt = Date.now()
      return paid
    })
    .finally(() => {
      paidPlanInflight = null
    })
  return paidPlanInflight
}

/** Forgets the plan read so far: the session changed, so it may be another account's. */
export function clearTTSPlanCache(): void {
  paidPlanReadAt = null
  paidPlanInflight = null
}

async function synthesizePiece(text: string, voice: string | undefined): Promise<ArrayBuffer> {
  const { url } = await backgroundOrpcClient.speech.synthesize({
    text,
    ...(voice !== undefined && { voice }),
  })
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Could not download the speech audio: ${response.status}`)
  }
  return await response.arrayBuffer()
}

/**
 * The text read aloud by Read Frog's own speech service (Azure, whose voices
 * Edge TTS also reads in). The voice is passed by name: one the service's
 * region lacks, or a model voice (`en-US-Harper:MAI-Voice-2`) it does not
 * offer, reads in the account's multilingual voice instead, which works out
 * the language from the text. It reads at the speed saved in the account's
 * speech settings on the website: the API takes no rate, pitch or volume.
 */
async function synthesizeWithReadFrogSpeech(
  params: EdgeTTSRequestParams,
): Promise<TTSSynthesizeResponse> {
  // A name outside the API's pattern would fail the whole request.
  const voice = speechVoiceNameSchema.safeParse(params.voice).data
  try {
    // The API counts UTF-16 code units, which never outnumber UTF-8 bytes.
    const pieces = splitTextByUtf8Bytes(params.text, SPEECH_TEXT_MAX_LENGTH)
    const audio = await Promise.all(pieces.map((text) => synthesizePiece(text, voice)))
    return { ok: true, audio: concatArrayBuffers(audio), contentType: SPEECH_AUDIO_CONTENT_TYPE }
  } catch (error) {
    log.warn("Read Frog speech failed", { error })
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      error: {
        code: isORPCPublicAppError(error, "SPEECH_DAILY_LIMIT_REACHED")
          ? "READ_FROG_SPEECH_DAILY_LIMIT_REACHED"
          : "READ_FROG_SPEECH_FAILED",
        message,
      },
    }
  }
}

/**
 * Reads with the Read Frog voice when the setting is on and the account is on
 * Pro or Ultra, and with Edge TTS otherwise. When Edge TTS fails for a Pro or
 * Ultra account, the failure says so, for the toast to offer the switch.
 */
export async function synthesizeReadAloud({
  useReadFrogVoice,
  ...params
}: TTSSynthesizeRequest): Promise<TTSSynthesizeResponse> {
  if (useReadFrogVoice && (await isOnPaidPlan())) {
    return await synthesizeWithReadFrogSpeech(params)
  }

  const edgeResponse = await synthesizeEdgeTTS(params)
  if (edgeResponse.ok || TEXT_ERROR_CODES.has(edgeResponse.error.code) || !(await isOnPaidPlan())) {
    return edgeResponse
  }
  return { ...edgeResponse, canSwitchToReadFrogVoice: true }
}
