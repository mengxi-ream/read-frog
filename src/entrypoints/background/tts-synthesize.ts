import type { EdgeTTSErrorCode } from "@/types/edge-tts"
import type { TTSSynthesizeRequest, TTSSynthesizeResponse } from "@/types/tts-synthesize"
import type { EdgeTTSRequestParams } from "@/utils/server/edge-tts/types"
import {
  SPEECH_PITCH_MAX,
  SPEECH_PITCH_MIN,
  SPEECH_RATE_MAX,
  SPEECH_RATE_MIN,
  SPEECH_TEXT_MAX_LENGTH,
  SPEECH_VOLUME_MAX,
  SPEECH_VOLUME_MIN,
  speechVoiceNameSchema,
} from "@read-frog/api-contract"
import { createLogger } from "@/utils/logging/logger"
import { isORPCPublicAppError, isORPCUnauthorizedError } from "@/utils/notebase/errors"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { synthesizeEdgeTTS } from "@/utils/server/edge-tts/api"
import { splitTextByLength } from "@/utils/server/edge-tts/chunk"
import { concatArrayBuffers } from "@/utils/server/edge-tts/synthesize"

const log = createLogger("background/tts-synthesize")

// The text itself is at fault: the Read Frog voice would refuse it as well.
const TEXT_ERROR_CODES: ReadonlySet<EdgeTTSErrorCode> = new Set(["INVALID_TEXT", "TEXT_TOO_LONG"])

// Both read MP3 at 24 kHz, 48 kbit/s mono, so pieces join like Edge TTS chunks.
const SPEECH_AUDIO_CONTENT_TYPE = "audio/mpeg"

/**
 * How long a plan answer is kept, paid or not (a 401 answers "signed out"),
 * besides being dropped on every session cookie change (proxy-fetch). A kept
 * answer that went stale sends at most this long of reads the wrong way: to
 * Edge TTS just after an upgrade, or to the speech API, which refuses them,
 * after a session ended without a cookie change.
 */
const PLAN_TTL_MS = 60_000

/**
 * How long a lookup that failed (timed out, network, server error) is kept: it
 * says nothing about the plan, so a paid account is back on its voice soon,
 * while an API that hangs costs one wait every few seconds, not every read.
 */
const FAILED_PLAN_LOOKUP_TTL_MS = 10_000

/**
 * The plan is read before Edge TTS on every read with the switch on, and after
 * every Edge TTS failure, and the background's oRPC client has no timeout of
 * its own: an API that hangs must not hold read-aloud with it.
 */
const PLAN_READ_TIMEOUT_MS = 3_000

let cachedPlan: { paid: boolean; expiresAt: number } | null = null
let planInflight: Promise<boolean> | null = null

async function readPlan(): Promise<{ paid: boolean; ttl: number }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PLAN_READ_TIMEOUT_MS)
  try {
    const { plan } = await backgroundOrpcClient.billing.status(undefined, {
      signal: controller.signal,
    })
    return { paid: plan === "pro" || plan === "ultra", ttl: PLAN_TTL_MS }
  } catch (error) {
    if (isORPCUnauthorizedError(error)) return { paid: false, ttl: PLAN_TTL_MS }
    log.debug("Could not read the plan", { error })
    return { paid: false, ttl: FAILED_PLAN_LOOKUP_TTL_MS }
  } finally {
    clearTimeout(timer)
  }
}

function isOnPaidPlan(): Promise<boolean> {
  if (cachedPlan && Date.now() < cachedPlan.expiresAt) {
    return Promise.resolve(cachedPlan.paid)
  }
  planInflight ??= readPlan()
    .then(({ paid, ttl }) => {
      cachedPlan = { paid, expiresAt: Date.now() + ttl }
      return paid
    })
    .finally(() => {
      planInflight = null
    })
  return planInflight
}

/** Forgets the plan read so far: the session changed, so it may be another account's. */
export function clearTTSPlanCache(): void {
  cachedPlan = null
  planInflight = null
}

interface SpeechProsody {
  rate?: number
  pitch?: number
  volume?: number
}

function toWholeNumberWithin(value: string | undefined, min: number, max: number) {
  const number = Number.parseInt(value ?? "", 10)
  if (Number.isNaN(number)) return undefined
  return Math.min(max, Math.max(min, number))
}

/**
 * The extension's speed, pitch and volume (`"+20%"`, `"-10Hz"`, each from -100
 * to 100) as the speech API takes them: whole numbers within its ranges, of
 * which only the speed's is narrower (-50 to 100). One that can't be read is
 * left out, and the API then reads at the speed saved on the website, or the
 * voice's own pitch and volume.
 */
export function toSpeechProsody({
  rate,
  pitch,
  volume,
}: Pick<EdgeTTSRequestParams, "rate" | "pitch" | "volume">): SpeechProsody {
  const prosody: SpeechProsody = {
    rate: toWholeNumberWithin(rate, SPEECH_RATE_MIN, SPEECH_RATE_MAX),
    pitch: toWholeNumberWithin(pitch, SPEECH_PITCH_MIN, SPEECH_PITCH_MAX),
    volume: toWholeNumberWithin(volume, SPEECH_VOLUME_MIN, SPEECH_VOLUME_MAX),
  }
  return Object.fromEntries(
    Object.entries(prosody).filter(([, value]) => value !== undefined),
  ) as SpeechProsody
}

async function synthesizePiece(
  text: string,
  voice: string | undefined,
  prosody: SpeechProsody,
): Promise<ArrayBuffer> {
  const { url } = await backgroundOrpcClient.speech.synthesize({
    text,
    ...(voice !== undefined && { voice }),
    ...prosody,
  })
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Could not download the speech audio: ${response.status}`)
  }
  return await response.arrayBuffer()
}

/**
 * The text read aloud by Read Frog's own speech service (Azure, whose voices
 * Edge TTS also reads in), at the extension's speed, pitch and volume. The
 * voice is passed by name, and the service reads in the account's
 * multilingual voice, which works out the language from the text, when it has
 * no voice by that name: one its region lacks, or a model voice it does not
 * offer (`en-US-Ava:DragonHDLatestNeural`). A model voice whose name the API's
 * pattern refuses (`en-US-Harper:MAI-Voice-2`) is left out of the request, with
 * the same result.
 */
async function synthesizeWithReadFrogSpeech(
  params: EdgeTTSRequestParams,
): Promise<TTSSynthesizeResponse> {
  // A name outside the API's pattern would fail the whole request.
  const voice = speechVoiceNameSchema.safeParse(params.voice).data
  const prosody = toSpeechProsody(params)
  try {
    const pieces = splitTextByLength(params.text, SPEECH_TEXT_MAX_LENGTH)
    const audio = await Promise.all(pieces.map((text) => synthesizePiece(text, voice, prosody)))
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
