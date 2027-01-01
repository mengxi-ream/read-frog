import type { HostedAiFeature } from "@read-frog/api-contract"
import type {
  AISDKReasoning,
  BuiltInAiProviderId,
  HostedAiReasoning,
  LLMProviderConfig,
} from "@read-frog/providers"
import type { JSONValue, StreamTextOnErrorCallback } from "ai"
import type { Browser } from "#imports"
import type { AnalyticsFailureReason } from "@/types/analytics"
import type { SelectionToolbarCustomActionOutputType } from "@/types/config/selection-toolbar"
import type { ErrorAction } from "@/utils/error-action"
import type { BuiltInAiPromptDiagnostics } from "@/utils/hosted-ai/diagnostics"
import type { NoteSuggestionEnvelope } from "@/utils/note-suggestion/types"
import type { PromptInstructions } from "@/utils/prompts/instructions"

interface BaseBackgroundStreamSerializablePayload {
  providerId: string
  /**
   * Built-in AI only: the reasoning level a provider ref resolved together with
   * the cache identity this request's output is filed under, so the entry holds
   * what that level wrote. Null asks for none. Where it is left out, the
   * background asks for the level picked for the request's use on the model
   * (`builtInAiReasoningUse`), else the use's default.
   */
  builtInAiReasoning?: HostedAiReasoning | null
  /**
   * Built-in AI only: the use whose level a request without `builtInAiReasoning`
   * runs at (`HostedAiReasoningUse`): an AI action's id, or the Translation
   * Hub's own use. Left out, the request's feature.
   */
  builtInAiReasoningUse?: string
  /** Built-in AI only: what the prompt was made of, for the request's ledger row. */
  builtInAiDiagnostics?: BuiltInAiPromptDiagnostics
  /** Hosted billing idempotency key. Ignored by local/BYOK providers. */
  requestId?: string
  /** Blocks get Claude cache breakpoints on a BYOK request; see `InstructionBlocks`. */
  instructions?: PromptInstructions
  prompt?: string
  messages?: JSONValue[]
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  frequencyPenalty?: number
  presencePenalty?: number
  seed?: number
  stopSequences?: string[]
  reasoning?: AISDKReasoning
  providerOptions?: Record<string, Record<string, JSONValue>>
}

/** The hosted features that stream plain text through the `stream-text` port. */
export type HostedAiTextStreamFeature = Extract<
  HostedAiFeature,
  | "pageTranslation"
  | "selectionTranslation"
  | "videoSubtitles"
  | "inputTranslation"
  | "languageDetection"
>

/**
 * Which hosted text route to call — normally one per feature, but video
 * subtitles has two: line/summary translation and segmentation, which is a
 * separate route because it carries a much larger output budget (and so a
 * larger credit reservation) than a subtitle line should ever reserve.
 *
 * So this is a superset of `HostedAiTextStreamFeature`: the server still bills
 * both subtitle routes against the single `videoSubtitles` feature.
 */
export type HostedAiTextStreamRoute = HostedAiTextStreamFeature | "videoSubtitlesSegmentation"

export type BackgroundStreamTextSerializablePayload = BaseBackgroundStreamSerializablePayload &
  (
    | {
        providerKind: "local"
        /** Model and generation settings captured with the caller's cache identity. */
        providerConfig?: LLMProviderConfig
        hostedFeature?: never
      }
    | {
        providerKind: "system"
        providerId: BuiltInAiProviderId
        providerConfig?: never
        hostedFeature: HostedAiTextStreamRoute
      }
  )

export interface BackgroundStructuredObjectOutputField {
  name: string
  type: SelectionToolbarCustomActionOutputType
}

export interface ThinkingSnapshot {
  status: "thinking" | "complete"
  text: string
}

export interface BackgroundStreamSnapshot<TOutput> {
  output: TOutput
  thinking: ThinkingSnapshot
}

export type BackgroundTextStreamSnapshot = BackgroundStreamSnapshot<string>

export type BackgroundStructuredObjectStreamSnapshot = BackgroundStreamSnapshot<
  Record<string, unknown>
>

export type BackgroundStreamStructuredObjectSerializablePayload =
  BaseBackgroundStreamSerializablePayload & {
    outputSchema: BackgroundStructuredObjectOutputField[]
    /**
     * Built-in AI only: whether the action's id is a built-in action's. A
     * guest may run only those on Built-in AI, so the background refuses one
     * that is `false` when the reader has no session cookie. The server tells
     * built-in actions by their text, not by id, so it takes an unedited copy
     * for the built-in action: only the background refuses that one.
     */
    builtInAction?: boolean
  }

export type BackgroundStreamNoteSuggestionSerializablePayload =
  BaseBackgroundStreamSerializablePayload

export type BackgroundNoteSuggestionStreamSnapshot =
  BackgroundStreamSnapshot<NoteSuggestionEnvelope>

export const BACKGROUND_STREAM_PORTS = {
  streamText: "stream-text",
  streamStructuredObject: "stream-structured-object",
  streamNoteSuggestion: "stream-note-suggestion",
} as const

export type BackgroundStreamChannel = keyof typeof BACKGROUND_STREAM_PORTS
export type BackgroundStreamPortName = (typeof BACKGROUND_STREAM_PORTS)[BackgroundStreamChannel]

export interface BackgroundStreamResponseMap {
  streamText: BackgroundTextStreamSnapshot
  streamStructuredObject: BackgroundStructuredObjectStreamSnapshot
  streamNoteSuggestion: BackgroundNoteSuggestionStreamSnapshot
}

export interface StreamPortErrorPayload {
  message: string
  /** What the user can do about it, when the background knows. */
  action?: ErrorAction
  /** Classified where the original error still exists, for failure analytics. */
  reason?: AnalyticsFailureReason
  /** A failed Built-in AI call's id on the server, for the user to quote in a report. */
  builtInAiRequestId?: string
}

export type StreamPortResponse<T = string> =
  | { type: "chunk"; streamRequestId: string; data: T }
  | { type: "done"; streamRequestId: string; data: T }
  | { type: "error"; streamRequestId: string; error: StreamPortErrorPayload }

type DistributiveOmit<T, K extends string> = T extends unknown ? Omit<T, K> : never

export type StreamPortResponseWithoutStreamRequestId<T = string> = DistributiveOmit<
  StreamPortResponse<T>,
  "streamRequestId"
>

export interface StreamPortStartMessage<TSerializablePayload> {
  type: "start"
  streamRequestId: string
  payload: TSerializablePayload
}

export interface StreamPortPingMessage {
  type: "ping"
  streamRequestId: string
}

export type StreamPortRequestMessage<TSerializablePayload> =
  | StreamPortStartMessage<TSerializablePayload>
  | { type: "ping"; streamRequestId: string }

export type StartMessageParseResult<TSerializablePayload> =
  | { success: true; message: StreamPortStartMessage<TSerializablePayload> }
  | { success: false; streamRequestId?: string }

type AISDKStreamTextError = Parameters<StreamTextOnErrorCallback>[0]["error"]

export interface StreamRuntimeOptions<TResponse = unknown> {
  signal?: AbortSignal
  onChunk?: (snapshot: TResponse) => void
  onError?: (error: AISDKStreamTextError) => void
}

export type StreamPortHandler = (port: Browser.runtime.Port) => void
