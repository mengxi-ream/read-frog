import type { ContextLimits } from "./budget"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"

/**
 * A step that does not fit what Built-in AI takes. Told apart from every
 * other refusal so the turn can cut what it holds and send it again.
 */
export class ChatContextOverflowError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "ChatContextOverflowError"
  }
}

/**
 * A step Built-in AI refused as larger than its caller's plan takes, with the
 * limits it named (`HOSTED_AI_CHAT_STEP_TOO_LARGE`): the turn sized the
 * conversation for another plan, one it could not read or that has changed
 * since. The turn holds the rest of its steps to these.
 */
export class ChatStepTooLargeError extends ChatContextOverflowError {
  readonly limits: ContextLimits

  constructor(limits: ContextLimits, options?: ErrorOptions) {
    super("The step is larger than the caller's plan takes", options)
    this.name = "ChatStepTooLargeError"
    this.limits = limits
  }
}

/**
 * A step that ended before it had finished, with no error of its provider's
 * to say why: an answer that broke off, tool calls written and not run (the
 * step ended on the output limit, a filter or a gateway's own finish reason),
 * or Built-in AI's stream ending with no finish for the step. `how` says
 * which, for the log.
 */
export class ChatAnswerCutOffError extends Error {
  constructor(how: string) {
    super(`The answer was cut off before it finished (${how})`)
    this.name = "ChatAnswerCutOffError"
  }
}

/**
 * A step whose model was not sent its images: its provider said it left them
 * out (an AI SDK warning that a file part is not supported), and the model
 * answered without them; or Built-in AI could not carry them, and the step was
 * not sent.
 */
export class ChatImagesRefusedError extends Error {
  constructor(options?: ErrorOptions) {
    super("The model was not sent the images", options)
    this.name = "ChatImagesRefusedError"
  }
}

/**
 * What a turn can do about a step a provider refused because of the
 * conversation it was sent, and then send the step again, once:
 * - `shrink`: the conversation is longer than the model takes, so leave the
 *   earlier tool results that are large, and the earlier images, out of it;
 * - `strip`: the provider no longer takes back what it attached to its earlier
 *   answers, so leave that out (`stripProviderState`).
 */
export type ContextRecovery = "shrink" | "strip"

/**
 * How the providers say a request is longer than the model's context window.
 * The user's own provider can be any of them, behind any gateway, and none
 * gives the error a code they share, so it is told by its words:
 * OpenAI and its kin "maximum context length" and "context window", Claude
 * "prompt is too long", Gemini "exceeds the maximum number of tokens", xAI
 * "maximum prompt length", Groq and Cerebras "reduce the length of the
 * messages", Bedrock "input is too long", Cohere "too many tokens", Moonshot
 * "exceeded model token limit", Qwen "range of input length", llama.cpp
 * "context size".
 */
const TOO_LONG =
  /context[ _-]?length|context window|context size|maximum prompt length|prompt is too long|input is too long|too many tokens|exceeds the maximum number of tokens|reduce the length of the messages|token limit|range of input length|request exceeds the maximum/i

/**
 * How the providers refuse their own earlier answers once the conversation
 * around them changed or another model reads them: Claude's thinking blocks
 * ("bound to a different conversation", "Invalid `signature`", "cannot be
 * modified"), OpenAI's reasoning items sent without what came with them, and
 * Gemini's thought signatures.
 */
const STALE_PROVIDER_STATE =
  /bound to a different conversation|invalid `?signature`?|blocks? in the latest assistant message cannot be modified|provided without its required|item with id .{1,80} not found|encrypted content .{0,80}could not be|thought[_ ]?signature/i

/**
 * How a provider says the account is sending too much for now, which some word
 * much as they word a conversation that is too long: Bedrock's "Too many
 * tokens, please wait before trying again" and "Too many tokens per day". A
 * shorter conversation would be refused as well, so it is not cut for these.
 */
const THROTTLED = /rate.?limit|throttl|please wait|per (?:minute|hour|day)/i

const MAX_CAUSE_DEPTH = 5

/** Everything the error and what caused it say, a provider's response body included. */
function errorText(error: unknown): string {
  const texts: string[] = []
  let current = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
    if (typeof current !== "object" || current === null) break
    const { message, responseBody, cause, lastError } = current as Record<string, unknown>
    if (typeof message === "string") texts.push(message)
    if (typeof responseBody === "string") texts.push(responseBody)
    // The AI SDK's RetryError keeps the provider's error in `lastError`.
    current = cause ?? lastError
  }
  return texts.join("\n")
}

/**
 * How a provider refuses an image, or a model that reads none says so: OpenAI
 * "image_url is only supported by certain models", DeepSeek's text models
 * "unknown variant `image_url`", OpenRouter "No endpoints found that support
 * image input", Ollama and LM Studio "does not support images" or "vision",
 * the AI SDK "'file part media type image/webp' functionality not supported"
 * (or "DeepSeek image media type"), llama.cpp "Failed to load image or audio
 * file" for a format it cannot decode, and a provider's own limits on an
 * image's size or format.
 */
const IMAGE_REFUSED =
  /image_url|image input|images? (?:are |is )?not supported|(?:does not|doesn't|do not|cannot|can't) (?:support|accept|process|read|handle) (?:images?|vision)|vision is not|unsupported image|invalid image|failed to load image|image (?:format|type|size|exceeds|is too large)|media type/i

/**
 * Whether a step was refused, or its model went without the images it was
 * sent, because of those images: the turn can then go on without them.
 */
export function isImageRefusal(error: unknown): boolean {
  return error instanceof ChatImagesRefusedError || IMAGE_REFUSED.test(errorText(error))
}

export function getContextRecovery(error: unknown): ContextRecovery | null {
  if (error instanceof ChatContextOverflowError) return "shrink"
  // A 429, whatever its words.
  if (classifyFailureReason(error) === "rate_limited") return null
  const text = errorText(error)
  if (STALE_PROVIDER_STATE.test(text)) return "strip"
  if (TOO_LONG.test(text) && !THROTTLED.test(text)) return "shrink"
  return null
}
