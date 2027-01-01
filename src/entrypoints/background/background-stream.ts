import type {
  HostedAiFeature,
  HostedAiRateLimitErrorData,
  PublicAppErrorCode,
} from "@read-frog/api-contract"
import type { HostedAiModel, TranslateProviderConfig } from "@read-frog/providers"
import type { Browser } from "#imports"
import type { BackgroundGenerateTextPayload } from "@/types/background-generate-text"
import type {
  BackgroundNoteSuggestionStreamSnapshot,
  BackgroundStreamNoteSuggestionSerializablePayload,
  BackgroundStreamPortName,
  BackgroundStreamSnapshot,
  BackgroundStreamStructuredObjectSerializablePayload,
  BackgroundStreamTextSerializablePayload,
  BackgroundStructuredObjectOutputField,
  BackgroundStructuredObjectStreamSnapshot,
  BackgroundTextStreamSnapshot,
  HostedAiTextStreamRoute,
  StartMessageParseResult,
  StreamPortHandler,
  StreamPortRequestMessage,
  StreamPortResponse,
  StreamPortResponseWithoutStreamRequestId,
  StreamRuntimeOptions,
  ThinkingSnapshot,
} from "@/types/background-stream"
import type { ErrorAction } from "@/utils/error-action"
import type { HostedAiReasoningUse } from "@/utils/hosted-ai/reasoning"
import type { HostedAiModelTier, HostedAiReasoning } from "@/utils/hosted-ai/types"
import {
  HostedAiModelUnavailableDataSchema,
  HostedAiNoteSuggestionObjectSchema,
  HostedAiNoteSuggestionStreamInputSchema,
  HostedAiOutputFieldTypeSchema,
  HostedAiQuotaExhaustedDataSchema,
  HostedAiRateLimitErrorDataSchema,
  HostedAiStreamStructuredObjectInputSchema,
  HostedAiStreamTextInputSchema,
  HostedAiTierRestrictedDataSchema,
} from "@read-frog/api-contract"
import {
  buildLocalGenerateTextParams,
  findHostedAiModel,
  getBuiltInAiModelId,
  getHostedAiModelName,
  isLLMProviderConfig,
  llmProviderConfigItemSchema,
} from "@read-frog/providers"
import { getLanguageModelForConfig } from "@read-frog/providers/ai-sdk"
import { generateText, Output, parsePartialJson, streamText } from "ai"
import { z } from "zod"
import { BACKGROUND_STREAM_PORTS } from "@/types/background-stream"
import { createStructuredObjectSchema } from "@/utils/ai/structured-object-schema"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { mayBeSignedIn } from "@/utils/auth/api-session"
import { PROVIDER_ATTRIBUTION } from "@/utils/constants/providers"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { creditPackAction, logInAction, upgradeAction } from "@/utils/error-action"
import { extractAISDKErrorMessage } from "@/utils/error/extract-message"
import { getAnalyticsFeatureForHostedFeature } from "@/utils/hosted-ai/analytics-feature"
import { buildHostedAiDiagnostics } from "@/utils/hosted-ai/diagnostics"
import {
  chooseHostedAiModelAction,
  getHostedAiModelBusyMessage,
  getHostedAiModelUnavailableMessage,
} from "@/utils/hosted-ai/model-errors"
import { readHostedAiReasoningChoice, readStoredHostedAiModels } from "@/utils/hosted-ai/models"
import { getRequestedHostedAiReasoningForUse } from "@/utils/hosted-ai/reasoning"
import { getBuiltInAiRequestId, withBuiltInAiRequestId } from "@/utils/hosted-ai/request-id"
import { hostedTextStreamRouteSchema, requireHostedFeature } from "@/utils/hosted-ai/routing"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { noteSuggestionEnvelopeSchema } from "@/utils/note-suggestion/types"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { toHostedAiInstructions } from "@/utils/prompts/instructions"
import { getModelById } from "@/utils/providers/model"
import { toModelInstructions } from "@/utils/providers/prompt-cache"
import { getHostedFeatureForRoute } from "@/utils/providers/provider-ref"
import { isBuiltInAiProviderId } from "@/utils/providers/provider-registry"
import { attachRequestErrorMeta } from "@/utils/request/retry-policy"

const log = createLogger("background/background-stream")

const invalidStreamStartPayloadMessage = "Invalid stream start payload"
const aiStreamProtocolErrorMessage = "Invalid AI stream response."
const aiOutputValidationErrorMessage = "AI output does not match the expected format."
const aiOutputLengthLimitErrorMessage =
  "The AI output reached the length limit. Please reduce the requested output length and try again."

type AiStreamPart = Record<string, unknown> & { type: string }

type HostedStreamFn = (
  input: Record<string, unknown>,
  options?: { signal?: AbortSignal },
) => Promise<AsyncIterable<unknown>>

function createStreamAbortError(message: string) {
  return new DOMException(message, "AbortError")
}

export function isAbortLikeError(error: unknown) {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  )
}

const streamPortStartEnvelopeSchema = z.object({
  type: z.literal("start"),
  streamRequestId: z.string().trim().min(1),
  payload: z.unknown(),
})

const baseStreamPayloadSchema = z.object({ providerId: z.string().trim().min(1) }).loose()

const streamTextPayloadSchema = z.discriminatedUnion("providerKind", [
  baseStreamPayloadSchema
    .extend({
      providerKind: z.literal("local"),
      providerId: z
        .string()
        .trim()
        .min(1)
        .refine((id) => !isBuiltInAiProviderId(id)),
      providerConfig: llmProviderConfigItemSchema.optional(),
      hostedFeature: z.never().optional(),
    })
    .refine(
      ({ providerId, providerConfig }) => !providerConfig || providerConfig.id === providerId,
    ),
  baseStreamPayloadSchema.extend({
    providerKind: z.literal("system"),
    providerId: z.string().refine(isBuiltInAiProviderId),
    providerConfig: z.never().optional(),
    hostedFeature: hostedTextStreamRouteSchema,
  }),
])

// Transport-level check for BOTH provider kinds, so only the enum comes from
// the contract; hosted-only constraints (name length, field count) are applied
// by the contract input schema right before the hosted call.
const structuredObjectFieldSchema = z.object({
  name: z.string().trim().min(1),
  type: HostedAiOutputFieldTypeSchema,
})

const structuredObjectPayloadSchema = z
  .object({
    providerId: z.string().trim().min(1),
    outputSchema: z.array(structuredObjectFieldSchema).min(1),
  })
  .loose()
  .superRefine((payload, ctx) => {
    const nameSet = new Set<string>()

    payload.outputSchema.forEach((field, index) => {
      if (nameSet.has(field.name)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate output schema name "${field.name}".`,
          path: ["outputSchema", index, "name"],
        })
        return
      }
      nameSet.add(field.name)
    })
  })

function createStartMessageParser<TSerializablePayload>(payloadSchema: z.ZodTypeAny) {
  return (msg: unknown): StartMessageParseResult<TSerializablePayload> => {
    const envelopeResult = streamPortStartEnvelopeSchema.safeParse(msg)
    if (!envelopeResult.success) {
      return { success: false }
    }

    const payloadResult = payloadSchema.safeParse(envelopeResult.data.payload)
    if (!payloadResult.success) {
      return {
        success: false,
        streamRequestId: envelopeResult.data.streamRequestId,
      }
    }

    return {
      success: true,
      message: {
        type: "start",
        streamRequestId: envelopeResult.data.streamRequestId,
        payload: payloadResult.data as TSerializablePayload,
      },
    }
  }
}

function createStreamPortHandler<TSerializablePayload, TResponse>(
  streamFn: (
    serializablePayload: TSerializablePayload,
    options: StreamRuntimeOptions<TResponse>,
  ) => Promise<TResponse>,
  startMessageParser: (msg: unknown) => StartMessageParseResult<TSerializablePayload>,
) {
  return (port: Browser.runtime.Port) => {
    const abortController = new AbortController()
    let isActive = true
    let hasStarted = false
    let streamRequestId: string | undefined
    let messageListener: ((rawMessage: unknown) => void) | undefined
    let disconnectListener: (() => void) | undefined

    const safePost = (response: StreamPortResponseWithoutStreamRequestId<TResponse>) => {
      if (!isActive || abortController.signal.aborted || !streamRequestId) {
        return
      }
      try {
        const message: StreamPortResponse<TResponse> = {
          ...response,
          streamRequestId,
        }
        port.postMessage(message)
      } catch (error) {
        log.error("Stream port post failed", { error })
      }
    }

    const cleanup = () => {
      if (!isActive) {
        return
      }
      isActive = false
      if (messageListener) {
        port.onMessage.removeListener(messageListener)
      }
      if (disconnectListener) {
        port.onDisconnect.removeListener(disconnectListener)
      }
    }

    disconnectListener = () => {
      abortController.abort(createStreamAbortError("stream port disconnected"))
      cleanup()
    }

    messageListener = async (rawMessage: unknown) => {
      const requestMessage = rawMessage as
        | StreamPortRequestMessage<TSerializablePayload>
        | undefined
      if (requestMessage?.type === "ping") {
        return
      }

      if (hasStarted) {
        return
      }

      const parseResult = startMessageParser(rawMessage)
      if (!parseResult.success) {
        if (parseResult.streamRequestId) {
          streamRequestId = parseResult.streamRequestId
          safePost({
            type: "error",
            error: { message: invalidStreamStartPayloadMessage },
          })
        }

        cleanup()
        try {
          port.disconnect()
        } catch {
          // The port may already be closed due to a race with onDisconnect.
          // This is expected during cleanup and safe to ignore.
        }
        return
      }

      const startMessage = parseResult.message
      streamRequestId = startMessage.streamRequestId
      hasStarted = true
      let streamError: unknown

      try {
        const result = await streamFn(startMessage.payload, {
          signal: abortController.signal,
          onChunk: (snapshot) => {
            safePost({ type: "chunk", data: snapshot })
          },
          onError: (error) => {
            if (streamError === undefined) {
              streamError = error
            }
          },
        })

        if (streamError !== undefined) {
          throw streamError instanceof Error
            ? new Error(streamError.message, { cause: streamError })
            : new Error(typeof streamError === "string" ? streamError : "Unknown stream error")
        }

        if (!abortController.signal.aborted) {
          safePost({ type: "done", data: result })
        }
      } catch (error) {
        const finalError = streamError ?? error
        if (abortController.signal.aborted || isAbortLikeError(finalError)) {
          return
        }

        log.error("Stream Function failed", {
          error: finalError,
          ...getLoggedBuiltInAiModel(startMessage.payload),
        })
        const builtInAiRequestId = getBuiltInAiRequestId(finalError)
        safePost({
          type: "error",
          error: {
            message: extractAISDKErrorMessage(finalError),
            action: finalError instanceof BackgroundStreamError ? finalError.action : undefined,
            reason: classifyFailureReason(finalError),
            ...(builtInAiRequestId && { builtInAiRequestId }),
          },
        })
      } finally {
        cleanup()
        try {
          port.disconnect()
        } catch {
          // The port may already be closed due to a race with onDisconnect.
          // This is expected during cleanup and safe to ignore.
        }
      }
    }

    port.onMessage.addListener(messageListener)
    port.onDisconnect.addListener(disconnectListener)
  }
}

function createStreamSnapshot<TOutput>(
  output: TOutput,
  thinking: ThinkingSnapshot,
): BackgroundStreamSnapshot<TOutput> {
  return {
    output: output !== null && typeof output === "object" ? { ...output } : output,
    thinking: { ...thinking },
  }
}

/** The Built-in AI model a failed stream ran on, for the log; nothing for the user's own providers. */
function getLoggedBuiltInAiModel(payload: unknown): { model?: string } {
  const providerId = isRecord(payload) ? payload.providerId : undefined
  const model = typeof providerId === "string" ? getBuiltInAiModelId(providerId) : null
  return model === null ? {} : { model }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export class BackgroundStreamError extends Error {
  constructor(
    readonly code: string,
    message: string,
    options?: { cause?: unknown; retryAfterMs?: number; action?: ErrorAction },
  ) {
    super(message, { cause: options?.cause })
    this.retryAfterMs = options?.retryAfterMs
    this.action = options?.action
  }

  readonly retryAfterMs?: number
  readonly action?: ErrorAction
}

function withRequestErrorMeta<T extends Error>(
  error: T,
  meta: {
    statusCode?: number
    isRetryable: boolean
    kind?: "rate-limit" | "bad-request" | "access-denied" | "output-length-limit" | "in-flight"
    retryAfterMs?: number
  },
): T {
  // Keep enumerable top-level fields as well as the symbol metadata. This is
  // robust across isolated extension/test realms where Symbol identities may
  // differ, and RequestQueue reads both representations.
  Object.assign(error, meta)
  return attachRequestErrorMeta(error, meta)
}

function toAiStreamPart(part: unknown): AiStreamPart {
  if (!isRecord(part) || typeof part.type !== "string" || part.type.trim().length === 0) {
    throw new BackgroundStreamError("stream_protocol_error", aiStreamProtocolErrorMessage)
  }

  return part as AiStreamPart
}

function getStringPartField(part: Record<string, unknown>, field: string): string {
  const value = part[field]
  if (typeof value !== "string") {
    throw new BackgroundStreamError("stream_protocol_error", aiStreamProtocolErrorMessage)
  }

  return value
}

function getStreamPartError(part: Record<string, unknown>): unknown {
  return "error" in part
    ? part.error
    : new BackgroundStreamError("stream_protocol_error", aiStreamProtocolErrorMessage)
}

function isOrpcRateLimitError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false
  }

  const candidate = error as { code?: unknown }
  return candidate.code === "TOO_MANY_REQUESTS"
}

function getOrpcErrorCode(error: unknown): string | undefined {
  return isRecord(error) && typeof error.code === "string" ? error.code : undefined
}

/**
 * The server builds this payload `satisfies HostedAiRateLimitErrorData`; the
 * same contract schema parses it back here, so the two ends cannot drift.
 */
function getHostedAiRateLimitData(error: unknown): HostedAiRateLimitErrorData | undefined {
  if (!isRecord(error)) {
    return undefined
  }

  const parsed = HostedAiRateLimitErrorDataSchema.safeParse(error.data)
  return parsed.success ? parsed.data : undefined
}

function getHostedAiRateLimitMessage(
  data: HostedAiRateLimitErrorData | undefined,
  models: HostedAiModelCatalog,
): string {
  // The model is busy, not the caller: their own limits are fine, so the
  // caller-scoped wording would blame them for it.
  if (data?.model) {
    return getHostedAiModelBusyMessage(
      getHostedAiModelName(models, data.model),
      (data.alternatives ?? []).map((id) => getHostedAiModelName(models, id)),
    )
  }
  switch (data?.quotaScope) {
    case "guest":
      return i18n.t("hostedAi.errors.guestRateLimited")
    case "user":
      return i18n.t("hostedAi.errors.userRateLimited")
    default:
      return i18n.t("hostedAi.errors.rateLimited")
  }
}

/** Offered only when the model is busy and another one could take the request now. */
function getHostedAiRateLimitAction(
  data: HostedAiRateLimitErrorData | undefined,
): ErrorAction | undefined {
  const alternative = data?.model ? data.alternatives?.[0] : undefined
  return alternative ? chooseHostedAiModelAction(alternative) : undefined
}

/**
 * What a server that holds a request id says when that id comes again while its
 * first send is still being answered (REA-99): how long to wait before asking
 * again.
 * The contract does not declare it, so it is read here; anything else in
 * `data`, such as the request id, is left alone.
 */
const HostedAiRequestInFlightDataSchema = z.object({
  reason: z.literal("in_flight"),
  retryAfterMs: z.number().nonnegative(),
})

/**
 * A request id the server has seen before. Sending it again gets the same 409,
 * so the queue stops here, unless the server is still answering the earlier
 * send: then it waits as long as the server says and asks again under the same
 * id. A server that predates `reason` never says that.
 */
function withHostedAiConflictMeta(error: Error): Error {
  const inFlight = HostedAiRequestInFlightDataSchema.safeParse(
    isRecord(error) ? error.data : undefined,
  )
  return withRequestErrorMeta(
    error,
    inFlight.success
      ? {
          statusCode: 409,
          isRetryable: true,
          kind: "in-flight",
          retryAfterMs: inFlight.data.retryAfterMs,
        }
      : { statusCode: 409, isRetryable: false },
  )
}

// Pinned with `satisfies` so a code renamed in the contract fails this build
// instead of silently falling through to the generic error path.
const HOSTED_AI_TIER_RESTRICTED = "HOSTED_AI_TIER_RESTRICTED" satisfies PublicAppErrorCode
const HOSTED_AI_QUOTA_EXHAUSTED = "HOSTED_AI_QUOTA_EXHAUSTED" satisfies PublicAppErrorCode
const HOSTED_AI_MODEL_UNAVAILABLE = "HOSTED_AI_MODEL_UNAVAILABLE" satisfies PublicAppErrorCode

/**
 * The model list a request was sent with, to name the models in its errors.
 * The server's error names models by id only; display names come from here.
 */
type HostedAiModelCatalog = readonly HostedAiModel[] | null

/**
 * The model cannot run: the server dropped it, or no provider of it has budget
 * left this week. Names what this account can run instead and offers to open
 * the first of them in the settings, but never switches by itself: another
 * model's output and price are the user's call. A payload that fails to parse
 * still names the model the request asked for.
 */
function createHostedAiModelUnavailableError(
  error: unknown,
  context: HostedAiErrorContext,
): BackgroundStreamError {
  const parsed = HostedAiModelUnavailableDataSchema.safeParse(
    isRecord(error) ? error.data : undefined,
  )
  const modelId = parsed.success ? parsed.data.model : context.model
  const alternatives = parsed.success ? parsed.data.alternatives : []
  if (modelId === undefined) {
    return new BackgroundStreamError(
      HOSTED_AI_MODEL_UNAVAILABLE,
      i18n.t("hostedAi.availability.serviceUnavailable"),
      { cause: error },
    )
  }
  return new BackgroundStreamError(
    HOSTED_AI_MODEL_UNAVAILABLE,
    getHostedAiModelUnavailableMessage(
      getHostedAiModelName(context.models, modelId),
      alternatives.map((id) => getHostedAiModelName(context.models, id)),
    ),
    { cause: error, action: chooseHostedAiModelAction(alternatives[0] ?? modelId) },
  )
}

/**
 * Every pool but Ultra's has a bigger plan above it, so running one dry offers
 * the upgrade. Ultra is the top of the ladder: it is offered an AI credit pack
 * instead. Unlike the content runtime, this does not first ask whether the
 * account may buy one now, since the error is built synchronously; the pack page
 * tells an account on a trial or with an unpaid renewal why not and what to do.
 * A payload that fails to parse still offers the upgrade — nearly everyone who
 * hits a wall is below Ultra.
 */
function getHostedAiQuotaExhaustedAction(
  error: unknown,
  context: HostedAiErrorContext,
): ErrorAction {
  const parsed = HostedAiQuotaExhaustedDataSchema.safeParse(
    isRecord(error) ? error.data : undefined,
  )
  const feature = context.feature && getAnalyticsFeatureForHostedFeature(context.feature)
  return parsed.success && parsed.data.policyId === "ultra-weekly-v1"
    ? creditPackAction("aiCredit", "extension_quota_exhausted", feature)
    : upgradeAction("extension_quota_exhausted", feature)
}

/**
 * Names the plan the wall asks for: "Pro or Ultra" when Pro is enough. A
 * payload that fails to parse, as from a server that predates `upgradeTo`,
 * reads as Ultra, the only plan that server walls behind.
 */
function getHostedAiTierRestrictedMessage(error: unknown): string {
  const parsed = HostedAiTierRestrictedDataSchema.safeParse(
    isRecord(error) ? error.data : undefined,
  )
  return parsed.success && parsed.data.upgradeTo === "pro"
    ? i18n.t("hostedAi.availability.proRequired")
    : i18n.t("hostedAi.availability.ultraRequired")
}

/** What a hosted request named, for its errors to name back. */
export interface HostedAiErrorContext {
  model?: string
  models: HostedAiModelCatalog
  /** The feature the request bills against; an upgrade link names it. */
  feature?: HostedAiFeature
}

const NO_HOSTED_AI_ERROR_CONTEXT: HostedAiErrorContext = { models: null }

export function normalizeHostedAiError(
  error: unknown,
  context: HostedAiErrorContext = NO_HOSTED_AI_ERROR_CONTEXT,
): unknown {
  switch (getOrpcErrorCode(error)) {
    case HOSTED_AI_MODEL_UNAVAILABLE:
      // Kind "access-denied" drains the queue backlog: every request behind
      // this one names the same model and would be refused the same way.
      return withRequestErrorMeta(createHostedAiModelUnavailableError(error, context), {
        isRetryable: false,
        kind: "access-denied",
      })
    case HOSTED_AI_TIER_RESTRICTED:
      return withRequestErrorMeta(
        new BackgroundStreamError(
          "HOSTED_AI_TIER_RESTRICTED",
          getHostedAiTierRestrictedMessage(error),
          { cause: error },
        ),
        { isRetryable: false, kind: "access-denied" },
      )
    case HOSTED_AI_QUOTA_EXHAUSTED:
      // Quota exhaustion may also use HTTP 429, but it is a billing-period hard limit:
      // never normalize it into the short-term pause-and-retry path. Kind
      // "access-denied" (never a statusCode) drains the queue backlog without
      // ever entering rate-limit classification.
      return withRequestErrorMeta(
        new BackgroundStreamError(
          "HOSTED_AI_QUOTA_EXHAUSTED",
          i18n.t("hostedAi.availability.quotaExhausted"),
          { cause: error, action: getHostedAiQuotaExhaustedAction(error, context) },
        ),
        { isRetryable: false, kind: "access-denied" },
      )
    case "UNAUTHORIZED":
      return withRequestErrorMeta(
        new BackgroundStreamError(
          "UNAUTHORIZED",
          i18n.t("hostedAi.availability.authenticationRequired"),
          { cause: error, action: logInAction() },
        ),
        { isRetryable: false, kind: "access-denied" },
      )
    case "CONFLICT":
      if (error instanceof Error) {
        return withHostedAiConflictMeta(error)
      }
      break
    default:
      break
  }

  if (isOrpcRateLimitError(error)) {
    // A busy model waits and retries like any rate limit: the same request
    // succeeds once a provider frees up, so it never fails the queue.
    const data = getHostedAiRateLimitData(error)
    return withRequestErrorMeta(
      new BackgroundStreamError("rate_limited", getHostedAiRateLimitMessage(data, context.models), {
        cause: error,
        retryAfterMs: data?.retryAfterMs,
        action: getHostedAiRateLimitAction(data),
      }),
      { statusCode: 429, isRetryable: true, kind: "rate-limit" },
    )
  }

  return error
}

/**
 * Runs one Built-in AI request under the id the server files it under. A caller whose
 * retries are the same request sends the id they share, as page translation does; a
 * request sent without one gets a fresh one here, so its failure still names a call to
 * look up on a server too old to say which id it used.
 */
async function runHostedRequest<T>(
  sentRequestId: string | undefined,
  run: (requestId: string) => Promise<T>,
): Promise<T> {
  const requestId = sentRequestId ?? getRandomUUID()
  try {
    return await run(requestId)
  } catch (error) {
    throw withBuiltInAiRequestId(error, requestId)
  }
}

async function* normalizeHostedPartStreamErrors(
  stream: AsyncIterable<unknown>,
  context: HostedAiErrorContext,
): AsyncGenerator {
  try {
    for await (const part of stream) {
      yield part
    }
  } catch (error) {
    throw normalizeHostedAiError(error, context)
  }
}

export interface HostedModelRequest {
  /** The fields every hosted request carries about its model. */
  fields: { model: string; modelTier: HostedAiModelTier; reasoning?: HostedAiReasoning }
  errorContext: HostedAiErrorContext
}

/**
 * What a Built-in AI request says about its model, decided here for every
 * feature so none can send a model without its level:
 * - `model`, from the provider id;
 * - `modelTier`, the model's tier in the last list this extension saw, for a
 *   server that reads tiers only (one that knows models goes by `model`);
 * - `reasoning`, the level a provider ref resolved for the cache entry this
 *   request fills, or, for a request without one, the level picked for its use
 *   on the model (`use`: the feature, an AI action's id, or the Translation
 *   Hub's own use), else the use's default. Language detection never carries
 *   one.
 */
export async function resolveHostedModelRequest(
  providerId: string,
  feature: HostedAiFeature,
  resolvedReasoning: HostedAiReasoning | null | undefined,
  use: HostedAiReasoningUse = feature,
): Promise<HostedModelRequest> {
  const modelId = getBuiltInAiModelId(providerId)
  if (modelId === null) {
    throw new BackgroundStreamError("invalid_request", "Invalid hosted AI request")
  }

  const languageDetection = feature === "languageDetection"
  const [models, choice] = await Promise.all([
    readStoredHostedAiModels(),
    languageDetection || resolvedReasoning !== undefined
      ? undefined
      : readHostedAiReasoningChoice(modelId, use),
  ])
  const model = findHostedAiModel(models, modelId)
  const reasoning = languageDetection
    ? undefined
    : resolvedReasoning !== undefined
      ? (resolvedReasoning ?? undefined)
      : getRequestedHostedAiReasoningForUse(model, use, choice)

  return {
    fields: {
      model: modelId,
      modelTier: model?.tier ?? "normal",
      ...(reasoning !== undefined && { reasoning }),
    },
    errorContext: { model: modelId, models, feature },
  }
}

function getStreamFinishReason(part: Record<string, unknown>): string | undefined {
  return typeof part.finishReason === "string" ? part.finishReason : undefined
}

/**
 * Reasoning is over once the answer starts coming out, so the first output delta
 * closes the thinking phase. Models that emit no reasoning at all never send
 * `reasoning-end`, and without this they would stay "thinking" for the whole
 * stream while their output is already rendering. Models that interleave need no
 * special case: a later `reasoning-delta` reopens the phase on its own.
 */
function endThinkingOnOutput(thinking: ThinkingSnapshot): ThinkingSnapshot {
  return thinking.status === "thinking" ? { ...thinking, status: "complete" } : thinking
}

function validateFinishedStream(hasFinish: boolean, finishReason: string | undefined): void {
  if (!hasFinish) {
    throw new BackgroundStreamError("stream_protocol_error", aiStreamProtocolErrorMessage)
  }

  if (finishReason === "length") {
    throw withRequestErrorMeta(
      new BackgroundStreamError("output_validation_failed", aiOutputLengthLimitErrorMessage),
      { isRetryable: false, kind: "output-length-limit" },
    )
  }
}

async function consumeTextPartStream(
  partStream: AsyncIterable<unknown>,
  options: {
    onChunk?: StreamRuntimeOptions<BackgroundTextStreamSnapshot>["onChunk"]
    signal?: AbortSignal
  },
): Promise<BackgroundTextStreamSnapshot> {
  const { onChunk, signal } = options
  let cumulativeText = ""
  let thinking: ThinkingSnapshot = {
    status: "thinking",
    text: "",
  }
  let hasFinish = false
  let finishReason: string | undefined

  for await (const rawPart of partStream) {
    if (signal?.aborted) {
      throw new DOMException("stream aborted", "AbortError")
    }

    const part = toAiStreamPart(rawPart)
    switch (part.type) {
      case "text-delta": {
        cumulativeText += getStringPartField(part, "text")
        thinking = endThinkingOnOutput(thinking)
        onChunk?.(createStreamSnapshot(cumulativeText, thinking))
        break
      }
      case "reasoning-start": {
        thinking = {
          ...thinking,
          status: "thinking",
        }
        break
      }
      case "reasoning-delta": {
        thinking = {
          status: "thinking",
          text: thinking.text + getStringPartField(part, "text"),
        }
        onChunk?.(createStreamSnapshot(cumulativeText, thinking))
        break
      }
      case "reasoning-end": {
        thinking = {
          ...thinking,
          status: "complete",
        }
        onChunk?.(createStreamSnapshot(cumulativeText, thinking))
        break
      }
      case "reasoning-file": {
        break
      }
      case "finish": {
        hasFinish = true
        finishReason = getStreamFinishReason(part)
        break
      }
      case "error": {
        throw getStreamPartError(part)
      }
      default: {
        break
      }
    }
  }

  validateFinishedStream(hasFinish, finishReason)

  thinking = {
    ...thinking,
    status: "complete",
  }

  return createStreamSnapshot(cumulativeText, thinking)
}

async function consumeStructuredObjectPartStream<TOutput extends Record<string, unknown>>(
  partStream: AsyncIterable<unknown>,
  options: {
    objectSchema: z.ZodType<TOutput>
    onChunk?: StreamRuntimeOptions<BackgroundStructuredObjectStreamSnapshot>["onChunk"]
    signal?: AbortSignal
  },
): Promise<BackgroundStreamSnapshot<TOutput>> {
  const { objectSchema, onChunk, signal } = options
  let cumulativeText = ""
  let cumulativeValue: Record<string, unknown> = {}
  let thinking: ThinkingSnapshot = {
    status: "thinking",
    text: "",
  }
  let hasFinish = false
  let finishReason: string | undefined

  for await (const rawPart of partStream) {
    if (signal?.aborted) {
      throw new DOMException("stream aborted", "AbortError")
    }

    const part = toAiStreamPart(rawPart)
    switch (part.type) {
      case "text-delta": {
        cumulativeText += getStringPartField(part, "text")
        thinking = endThinkingOnOutput(thinking)
        const partial = await parsePartialJson(cumulativeText)
        if (isRecord(partial.value)) {
          cumulativeValue = { ...cumulativeValue, ...partial.value }
          onChunk?.(createStreamSnapshot(cumulativeValue, thinking))
        }
        break
      }
      case "reasoning-start": {
        thinking = {
          ...thinking,
          status: "thinking",
        }
        break
      }
      case "reasoning-delta": {
        thinking = {
          status: "thinking",
          text: thinking.text + getStringPartField(part, "text"),
        }
        onChunk?.(createStreamSnapshot(cumulativeValue, thinking))
        break
      }
      case "reasoning-end": {
        thinking = {
          ...thinking,
          status: "complete",
        }
        onChunk?.(createStreamSnapshot(cumulativeValue, thinking))
        break
      }
      case "reasoning-file": {
        break
      }
      case "finish": {
        hasFinish = true
        finishReason = getStreamFinishReason(part)
        break
      }
      case "error": {
        throw getStreamPartError(part)
      }
      default: {
        break
      }
    }
  }

  validateFinishedStream(hasFinish, finishReason)

  try {
    const finalJson = await parsePartialJson(cumulativeText)
    const finalValue = objectSchema.parse(finalJson.value)
    thinking = {
      ...thinking,
      status: "complete",
    }

    return createStreamSnapshot(finalValue, thinking)
  } catch (error) {
    throw new BackgroundStreamError("output_validation_failed", aiOutputValidationErrorMessage, {
      cause: error,
    })
  }
}

async function createLocalTextPartStream(
  serializablePayload: Extract<BackgroundStreamTextSerializablePayload, { providerKind: "local" }>,
  options: StreamRuntimeOptions<BackgroundTextStreamSnapshot> = {},
): Promise<AsyncIterable<unknown>> {
  const {
    providerKind: _providerKind,
    providerId,
    providerConfig,
    instructions,
    ...streamTextParams
  } = serializablePayload
  const { signal, onError } = options

  const model = providerConfig
    ? getLanguageModelForConfig(providerConfig, PROVIDER_ATTRIBUTION)
    : await getModelById(providerId)
  const result = streamText({
    ...(streamTextParams as Parameters<typeof streamText>[0]),
    ...(providerConfig ? buildLocalGenerateTextParams(providerConfig) : {}),
    model,
    instructions: toModelInstructions(instructions, model),
    abortSignal: signal,
    onError: ({ error }) => {
      onError?.(error)
    },
  })

  return result.stream
}

/**
 * One oRPC procedure per hosted text feature: the server derives the billing
 * feature from the route path, so the payload's `hostedFeature` never rides
 * the wire — it explicitly selects which procedure to call. Resolved lazily
 * so importing this module never touches the client proxy.
 */
const HOSTED_TEXT_STREAM_PROCEDURES: Record<HostedAiTextStreamRoute, () => HostedStreamFn> = {
  pageTranslation: () =>
    backgroundOrpcClient.hostedAi.translate.streamText as unknown as HostedStreamFn,
  selectionTranslation: () =>
    backgroundOrpcClient.hostedAi.selectionTranslation.streamText as unknown as HostedStreamFn,
  // Subtitle lines and the video summary share one route; both bill as
  // videoSubtitles. Segmentation is the same feature on a wider-budget route.
  videoSubtitles: () =>
    backgroundOrpcClient.hostedAi.videoSubtitles.streamText as unknown as HostedStreamFn,
  videoSubtitlesSegmentation: () =>
    backgroundOrpcClient.hostedAi.videoSubtitles.streamSegmentation as unknown as HostedStreamFn,
  inputTranslation: () =>
    backgroundOrpcClient.hostedAi.inputTranslation.streamText as unknown as HostedStreamFn,
  languageDetection: () =>
    backgroundOrpcClient.hostedAi.languageDetection.streamText as unknown as HostedStreamFn,
}

async function createHostedTextPartStream(
  serializablePayload: Extract<BackgroundStreamTextSerializablePayload, { providerKind: "system" }>,
  signal?: AbortSignal,
): Promise<AsyncIterable<unknown>> {
  const { providerId, prompt, instructions, temperature, requestId, hostedFeature } =
    serializablePayload
  const route = requireHostedFeature(hostedFeature)
  const feature = getHostedFeatureForRoute(route)
  const { fields, errorContext } = await resolveHostedModelRequest(
    providerId,
    feature,
    serializablePayload.builtInAiReasoning,
    serializablePayload.builtInAiReasoningUse,
  )
  const diagnostics = await buildHostedAiDiagnostics(feature, {
    instructions,
    prompt,
    diagnostics: serializablePayload.builtInAiDiagnostics,
  })

  // The contract schema is the same one the server parses with, so a payload
  // it rejects fails here as invalid_request instead of a round trip to a 400.
  const input = HostedAiStreamTextInputSchema.safeParse({
    instructions: toHostedAiInstructions(instructions),
    prompt,
    temperature,
    ...fields,
    requestId,
    ...(diagnostics && { diagnostics }),
  })
  if (!input.success) {
    throw new BackgroundStreamError("invalid_request", "Invalid hosted AI request")
  }

  const procedure = HOSTED_TEXT_STREAM_PROCEDURES[route]()
  try {
    const stream = await procedure(input.data, { signal })
    return normalizeHostedPartStreamErrors(stream, errorContext)
  } catch (error) {
    throw normalizeHostedAiError(error, errorContext)
  }
}

/**
 * One text generation against either provider kind, collected into a string.
 *
 * Four callers are non-streaming `generateText` calls — the page summary, the
 * video summary, subtitle segmentation, and language detection — and the
 * hosted side has no non-streaming route, because quota reserve/settle, the
 * circuit breaker, and the ledger are stream-shaped end to end. Rather than
 * give each caller its own hosted branch, they all collapse onto this: the
 * hosted path reuses the same part stream and reader as page translation and
 * hands back the accumulated text.
 *
 * Lives here rather than beside its callers because it needs the
 * module-private `createHostedTextPartStream` (contract pre-validation, error
 * normalization, procedure lookup) and `consumeTextPartStream`.
 */
export async function generateTextForProviderRef(
  payload: BackgroundGenerateTextPayload,
  options: { signal?: AbortSignal } = {},
): Promise<string> {
  const { providerRef, hostedFeature, instructions, prompt, requestId, maxRetries } = payload
  const { signal } = options

  if (signal?.aborted) {
    throw new DOMException("stream aborted", "AbortError")
  }

  if (providerRef.kind === "system") {
    return runHostedRequest(requestId, async (hostedRequestId) => {
      const partStream = await createHostedTextPartStream(
        {
          providerKind: "system",
          providerId: providerRef.providerId,
          builtInAiReasoning: providerRef.reasoning,
          builtInAiDiagnostics: payload.builtInAiDiagnostics,
          requestId: hostedRequestId,
          hostedFeature: requireHostedFeature(hostedFeature),
          instructions,
          prompt,
        },
        signal,
      )
      const snapshot = await consumeTextPartStream(partStream, { signal })
      return snapshot.output.trim()
    })
  }

  // Local text generation needs a real LLM: pure translate providers (DeepLX,
  // Google, Microsoft) have no model to prompt. The payload type already says
  // LLM, but the wire is a trust boundary — a pre-update content script can
  // still send a translate-only ref — so re-widen and check for real.
  const localConfig = providerRef.config as TranslateProviderConfig
  if (!isLLMProviderConfig(localConfig)) {
    throw new BackgroundStreamError(
      "invalid_request",
      `Provider "${localConfig.id}" cannot generate text`,
    )
  }

  // Built from the config the ref carries, not looked up by id: every other
  // parameter below already comes from the ref, so re-reading storage would
  // pair a model from the current row with reasoning/temperature/providerOptions
  // computed from the snapshot the caller captured — and would fail outright
  // for a row deleted from another tab while the config was already in hand.
  const model = getLanguageModelForConfig(providerRef.config, PROVIDER_ATTRIBUTION)
  const { text } = await generateText({
    model,
    instructions: toModelInstructions(instructions, model),
    prompt,
    // maxRetries: 0 — retries belong to the RequestQueue, which meters them
    // against the token bucket; ai-sdk's hidden default (2) would issue extra
    // HTTP attempts invisible to the rate limiter.
    maxRetries: maxRetries ?? 0,
    abortSignal: signal,
    ...buildLocalGenerateTextParams(providerRef.config),
  })
  return text.trim()
}

export async function runStreamTextInBackground(
  serializablePayload: BackgroundStreamTextSerializablePayload,
  options: StreamRuntimeOptions<BackgroundTextStreamSnapshot> = {},
): Promise<BackgroundTextStreamSnapshot> {
  const { signal, onChunk } = options

  if (signal?.aborted) {
    throw new DOMException("stream aborted", "AbortError")
  }

  if (serializablePayload.providerKind === "system") {
    return runHostedRequest(serializablePayload.requestId, async (requestId) => {
      const partStream = await createHostedTextPartStream(
        { ...serializablePayload, requestId },
        signal,
      )
      return consumeTextPartStream(partStream, { onChunk, signal })
    })
  }

  const partStream = await createLocalTextPartStream(serializablePayload, options)
  return consumeTextPartStream(partStream, {
    onChunk,
    signal,
  })
}

async function createLocalStructuredObjectPartStream<TOutput extends Record<string, unknown>>(
  serializablePayload: BackgroundStreamNoteSuggestionSerializablePayload & {
    outputSchema?: BackgroundStructuredObjectOutputField[]
  },
  objectSchema: z.ZodType<TOutput>,
  options: StreamRuntimeOptions<BackgroundStructuredObjectStreamSnapshot> = {},
): Promise<AsyncIterable<unknown>> {
  const {
    providerId,
    outputSchema: _outputSchema,
    instructions,
    ...streamParams
  } = serializablePayload
  const { signal, onError } = options

  const model = await getModelById(providerId)
  const result = streamText({
    ...(streamParams as Parameters<typeof streamText>[0]),
    model,
    instructions: toModelInstructions(instructions, model),
    output: Output.object({
      schema: objectSchema,
    }),
    abortSignal: signal,
    onError: ({ error }) => {
      onError?.(error)
    },
  })

  return result.stream
}

async function createHostedStructuredObjectPartStream(
  serializablePayload: BackgroundStreamStructuredObjectSerializablePayload,
  signal?: AbortSignal,
): Promise<AsyncIterable<unknown>> {
  const { providerId, outputSchema, prompt, instructions, temperature, requestId } =
    serializablePayload
  // Without a session cookie the reader is a guest, who may run only the
  // built-in actions. The server's own check does not replace this one: see
  // `builtInAction`.
  if (serializablePayload.builtInAction === false && !(await mayBeSignedIn())) {
    throw withRequestErrorMeta(
      new BackgroundStreamError(
        "UNAUTHORIZED",
        i18n.t("hostedAi.availability.ownActionsLogInRequired"),
        { action: logInAction() },
      ),
      { isRetryable: false, kind: "access-denied" },
    )
  }
  const { fields, errorContext } = await resolveHostedModelRequest(
    providerId,
    "customAction",
    serializablePayload.builtInAiReasoning,
    serializablePayload.builtInAiReasoningUse,
  )
  const diagnostics = await buildHostedAiDiagnostics("customAction", {
    instructions,
    prompt,
    diagnostics: serializablePayload.builtInAiDiagnostics,
  })

  // Contract-schema parse converges the hosted-only constraints (field-name
  // length, field count) the transport check deliberately leaves loose for
  // BYOK, and fails locally instead of as a server 400.
  const input = HostedAiStreamStructuredObjectInputSchema.safeParse({
    instructions: toHostedAiInstructions(instructions),
    prompt,
    outputSchema,
    temperature,
    ...fields,
    requestId,
    ...(diagnostics && { diagnostics }),
  })
  if (!input.success) {
    throw new BackgroundStreamError("invalid_request", "Invalid hosted AI request")
  }

  try {
    const stream = await (
      backgroundOrpcClient.hostedAi.customAction.streamStructuredObject as unknown as HostedStreamFn
    )(input.data, { signal })
    return normalizeHostedPartStreamErrors(stream, errorContext)
  } catch (error) {
    throw normalizeHostedAiError(error, errorContext)
  }
}

export async function runStructuredObjectStreamInBackground(
  serializablePayload: BackgroundStreamStructuredObjectSerializablePayload,
  options: StreamRuntimeOptions<BackgroundStructuredObjectStreamSnapshot> = {},
): Promise<BackgroundStructuredObjectStreamSnapshot> {
  const { signal, onChunk } = options

  if (signal?.aborted) {
    throw new DOMException("stream aborted", "AbortError")
  }

  const objectSchema = createStructuredObjectSchema(serializablePayload.outputSchema)
  if (isBuiltInAiProviderId(serializablePayload.providerId)) {
    return runHostedRequest(serializablePayload.requestId, async (requestId) => {
      const partStream = await createHostedStructuredObjectPartStream(
        { ...serializablePayload, requestId },
        signal,
      )
      return consumeStructuredObjectPartStream(partStream, { objectSchema, onChunk, signal })
    })
  }

  const partStream = await createLocalStructuredObjectPartStream(
    serializablePayload,
    objectSchema,
    options,
  )
  return consumeStructuredObjectPartStream(partStream, {
    objectSchema,
    onChunk,
    signal,
  })
}

async function createHostedNoteSuggestionPartStream(
  serializablePayload: BackgroundStreamNoteSuggestionSerializablePayload,
  signal?: AbortSignal,
): Promise<AsyncIterable<unknown>> {
  const { providerId, prompt, instructions, temperature, requestId } = serializablePayload
  const { fields, errorContext } = await resolveHostedModelRequest(
    providerId,
    "noteSuggestion",
    serializablePayload.builtInAiReasoning,
    serializablePayload.builtInAiReasoningUse,
  )
  const diagnostics = await buildHostedAiDiagnostics("noteSuggestion", {
    instructions,
    prompt,
    diagnostics: serializablePayload.builtInAiDiagnostics,
  })

  const input = HostedAiNoteSuggestionStreamInputSchema.safeParse({
    instructions: toHostedAiInstructions(instructions),
    prompt,
    temperature,
    ...fields,
    requestId,
    ...(diagnostics && { diagnostics }),
  })
  if (!input.success) {
    throw new BackgroundStreamError("invalid_request", "Invalid hosted AI request")
  }

  try {
    const stream = await (
      backgroundOrpcClient.hostedAi.noteSuggestion
        .streamStructuredObject as unknown as HostedStreamFn
    )(input.data, { signal })
    return normalizeHostedPartStreamErrors(stream, errorContext)
  } catch (error) {
    throw normalizeHostedAiError(error, errorContext)
  }
}

export async function runNoteSuggestionStreamInBackground(
  serializablePayload: BackgroundStreamNoteSuggestionSerializablePayload,
  options: StreamRuntimeOptions<BackgroundNoteSuggestionStreamSnapshot> = {},
): Promise<BackgroundNoteSuggestionStreamSnapshot> {
  const { signal, onError } = options
  const { providerId, prompt, instructions } = serializablePayload

  if (signal?.aborted) {
    throw new DOMException("stream aborted", "AbortError")
  }

  if (!instructions || !prompt) {
    throw new BackgroundStreamError(
      "invalid_request",
      "Note suggestion requires instructions and prompt",
    )
  }

  // The card renders only the final result, so neither branch forwards onChunk.
  if (isBuiltInAiProviderId(providerId)) {
    // Hosted note suggestions stream the fixed contract object (the server
    // enforces it via Output.object). Its `action.createNewDictionaryAction`
    // and `action.targetActionId` fields belong to a richer server-driven flow
    // this client does not implement yet, so they are dropped in the envelope
    // adaptation below.
    return runHostedRequest(serializablePayload.requestId, async (requestId) => {
      const partStream = await createHostedNoteSuggestionPartStream(
        { ...serializablePayload, requestId },
        signal,
      )
      const hostedSnapshot = await consumeStructuredObjectPartStream(partStream, {
        objectSchema: HostedAiNoteSuggestionObjectSchema,
        signal,
      })
      const envelope = noteSuggestionEnvelopeSchema.safeParse({
        summaryFieldName: hostedSnapshot.output.action.summaryFieldName,
        notes: hostedSnapshot.output.notes,
      })
      if (!envelope.success) {
        throw new BackgroundStreamError(
          "output_validation_failed",
          aiOutputValidationErrorMessage,
          { cause: envelope.error },
        )
      }
      return createStreamSnapshot(envelope.data, hostedSnapshot.thinking)
    })
  }

  const partStream = await createLocalStructuredObjectPartStream(
    serializablePayload,
    noteSuggestionEnvelopeSchema,
    { signal, onError },
  )

  return consumeStructuredObjectPartStream(partStream, {
    objectSchema: noteSuggestionEnvelopeSchema,
    signal,
  })
}

const parseStreamTextStartMessage =
  createStartMessageParser<BackgroundStreamTextSerializablePayload>(streamTextPayloadSchema)
const parseStructuredObjectStartMessage =
  createStartMessageParser<BackgroundStreamStructuredObjectSerializablePayload>(
    structuredObjectPayloadSchema,
  )
const parseNoteSuggestionStartMessage =
  createStartMessageParser<BackgroundStreamNoteSuggestionSerializablePayload>(
    baseStreamPayloadSchema,
  )

export const handleStreamTextPort = createStreamPortHandler<
  BackgroundStreamTextSerializablePayload,
  BackgroundTextStreamSnapshot
>(runStreamTextInBackground, parseStreamTextStartMessage)

export const handleStreamStructuredObjectPort = createStreamPortHandler<
  BackgroundStreamStructuredObjectSerializablePayload,
  BackgroundStructuredObjectStreamSnapshot
>(runStructuredObjectStreamInBackground, parseStructuredObjectStartMessage)

export const handleStreamNoteSuggestionPort = createStreamPortHandler<
  BackgroundStreamNoteSuggestionSerializablePayload,
  BackgroundNoteSuggestionStreamSnapshot
>(runNoteSuggestionStreamInBackground, parseNoteSuggestionStartMessage)

export const BACKGROUND_STREAM_PORT_HANDLERS: Readonly<
  Record<BackgroundStreamPortName, StreamPortHandler>
> = {
  [BACKGROUND_STREAM_PORTS.streamText]: handleStreamTextPort,
  [BACKGROUND_STREAM_PORTS.streamStructuredObject]: handleStreamStructuredObjectPort,
  [BACKGROUND_STREAM_PORTS.streamNoteSuggestion]: handleStreamNoteSuggestionPort,
}

export function dispatchBackgroundStreamPort(port: Browser.runtime.Port): boolean {
  const handler = BACKGROUND_STREAM_PORT_HANDLERS[port.name as BackgroundStreamPortName]
  if (!handler) {
    return false
  }

  handler(port)
  return true
}
