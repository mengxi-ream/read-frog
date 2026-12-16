import type {
  HostedAiChatImageMediaType,
  HostedAiChatStepInput,
  HostedAiChatStreamPart,
} from "@read-frog/api-contract"
import type { LanguageModel } from "ai"
import type { HostedModelRequest } from "../background-stream"
import {
  HOSTED_AI_CHAT_IMAGE_MEDIA_TYPES,
  HostedAiChatStepInputSchema,
  HostedAiChatStepTooLargeDataSchema,
} from "@read-frog/api-contract"
import { bytesToBase64 } from "@/utils/base64"
import { hostedStepLimits } from "@/utils/chat/budget"
import {
  ChatAnswerCutOffError,
  ChatContextOverflowError,
  ChatImagesRefusedError,
  ChatStepTooLargeError,
} from "@/utils/chat/recovery"
import { EXTENSION_VERSION } from "@/utils/constants/app"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { withBuiltInAiRequestId } from "@/utils/hosted-ai/request-id"
import { createLogger } from "@/utils/logging/logger"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { isAnalyticsEnabled } from "@/utils/orpc/client-context"
import { BackgroundStreamError, normalizeHostedAiError } from "../background-stream"

const log = createLogger("background/chat/hosted-model")

export type LanguageModelV4 = Extract<LanguageModel, { specificationVersion: "v4" }>
type CallOptions = Parameters<LanguageModelV4["doStream"]>[0]
type StreamResult = Awaited<ReturnType<LanguageModelV4["doStream"]>>
type StreamPart = StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never

type HostedMessage = HostedAiChatStepInput["messages"][number]
type HostedUserPart = Extract<HostedMessage, { role: "user" }>["content"][number]
type HostedAssistantPart = Extract<HostedMessage, { role: "assistant" }>["content"][number]
type HostedToolPart = Extract<HostedMessage, { role: "tool" }>["content"][number]
type HostedProviderOptions = NonNullable<HostedAssistantPart["providerOptions"]>

/**
 * The server's refusal of a step past its caller's plan's limits, with the
 * limits it names, or null for any other error. One whose data this build
 * cannot read is still a step too large: the turn cuts it and sends it again.
 */
function toStepTooLarge(error: unknown): ChatContextOverflowError | null {
  if (typeof error !== "object" || error === null) return null
  const { code, data } = error as { code?: unknown; data?: unknown }
  if (code !== "HOSTED_AI_CHAT_STEP_TOO_LARGE") return null
  const parsed = HostedAiChatStepTooLargeDataSchema.safeParse(data)
  return parsed.success
    ? new ChatStepTooLargeError(hostedStepLimits(parsed.data.limits), { cause: error })
    : new ChatContextOverflowError("The step is larger than the caller's plan takes", {
        cause: error,
      })
}

function unsupported(what: string): never {
  throw new BackgroundStreamError("invalid_request", `Built-in AI Chat cannot send ${what}`)
}

/** `providerOptions` as a step may carry them back, or none when there is nothing in them. */
function carriedOptions(part: { providerOptions?: unknown }): {
  providerOptions?: HostedProviderOptions
} {
  const options = part.providerOptions
  return options && typeof options === "object" && Object.keys(options).length > 0
    ? { providerOptions: options as HostedProviderOptions }
    : {}
}

function toHostedToolResult(
  part: Extract<
    Extract<CallOptions["prompt"][number], { role: "tool" }>["content"][number],
    { type: "tool-result" }
  >,
): HostedToolPart {
  const { output } = part
  return {
    type: "tool-result",
    toolCallId: part.toolCallId,
    toolName: part.toolName,
    output:
      output.type === "content"
        ? {
            type: "content",
            value: output.value.map((item) =>
              item.type === "text" ? { type: "text", text: item.text } : unsupported("a file"),
            ),
          }
        : (output as HostedToolPart["output"]),
  }
}

function isHostedImageMediaType(mediaType: string): mediaType is HostedAiChatImageMediaType {
  return (HOSTED_AI_CHAT_IMAGE_MEDIA_TYPES as readonly string[]).includes(mediaType)
}

/**
 * An image the user attached, as a step carries one: its bytes in base64,
 * never a URL. Chat sends WebP it encoded itself. One a step cannot carry, by
 * its type or as a URL, is refused as a provider refuses an image: the turn
 * can then go on without the images.
 */
function toHostedImage(
  part: Extract<
    Extract<CallOptions["prompt"][number], { role: "user" }>["content"][number],
    { type: "file" }
  >,
): HostedUserPart {
  const { data, mediaType } = part
  if (data.type !== "data" || !isHostedImageMediaType(mediaType)) {
    throw new ChatImagesRefusedError()
  }
  return {
    type: "file",
    mediaType,
    data: {
      type: "data",
      data: typeof data.data === "string" ? data.data : bytesToBase64(data.data),
    },
  }
}

/**
 * Whether a schema issue is in one of the user's images, such as one that is
 * not what its media type says: the step is refused for its images, as a
 * provider refuses one, and not for its size.
 */
function isImageIssue(messages: readonly HostedMessage[], path: readonly PropertyKey[]): boolean {
  const [key, message, content, part] = path
  if (key !== "messages" || content !== "content") return false
  if (typeof message !== "number" || typeof part !== "number") return false
  const parts = messages[message]?.content
  return Array.isArray(parts) && parts[part]?.type === "file"
}

function toHostedMessage(message: CallOptions["prompt"][number]): HostedMessage {
  switch (message.role) {
    case "system":
      return { role: "system", content: message.content }
    case "user":
      return {
        role: "user",
        content: message.content.map((part) =>
          part.type === "text" ? { type: "text", text: part.text } : toHostedImage(part),
        ),
      }
    case "assistant":
      return {
        role: "assistant",
        content: message.content.flatMap((part): HostedAssistantPart[] => {
          switch (part.type) {
            case "text":
            case "reasoning":
              return [{ type: part.type, text: part.text, ...carriedOptions(part) }]
            case "tool-call":
              return [
                {
                  type: "tool-call",
                  toolCallId: part.toolCallId,
                  toolName: part.toolName,
                  input: part.input as never,
                  ...carriedOptions(part),
                },
              ]
            default:
              // Files and provider-run tools: Chat's tools all run in the extension.
              return []
          }
        }),
      }
    case "tool":
      return {
        role: "tool",
        content: message.content.flatMap((part) =>
          part.type === "tool-result" ? [toHostedToolResult(part)] : [],
        ),
      }
    default:
      return unsupported("this message")
  }
}

function toHostedTools(tools: CallOptions["tools"]): HostedAiChatStepInput["tools"] {
  return tools?.map((tool) =>
    tool.type === "function"
      ? {
          type: "function" as const,
          name: tool.name,
          ...(tool.description !== undefined && { description: tool.description }),
          inputSchema: tool.inputSchema as never,
          ...(tool.strict !== undefined && { strict: tool.strict }),
        }
      : unsupported("a provider's own tool"),
  )
}

/** A part of the step's answer as the AI SDK reads one, or null for a part this build does not know. */
function toStreamPart(part: HostedAiChatStreamPart): StreamPart | null {
  switch (part.type) {
    case "text-start":
    case "text-delta":
    case "text-end":
    case "reasoning-start":
    case "reasoning-delta":
    case "reasoning-end":
    case "tool-call":
      return part
    case "finish":
      return {
        type: "finish",
        finishReason: { unified: part.finishReason.unified, raw: part.finishReason.raw },
        usage: {
          inputTokens: {
            total: part.usage.inputTokens.total,
            noCache: part.usage.inputTokens.noCache,
            cacheRead: part.usage.inputTokens.cacheRead,
            cacheWrite: part.usage.inputTokens.cacheWrite,
          },
          outputTokens: {
            total: part.usage.outputTokens.total,
            text: part.usage.outputTokens.text,
            reasoning: part.usage.outputTokens.reasoning,
          },
        },
        ...(part.providerMetadata && { providerMetadata: part.providerMetadata }),
      }
    default:
      return null
  }
}

/**
 * Claude was sent thinking blocks it no longer accepts and the server had it
 * drop them, which the step's finish part reports. It means this conversation's
 * history was changed without `stripProviderState`: the step still answers, at
 * the price of thinking again and of the prompt cache from the dropped block
 * on. Never expected, so it is logged for whoever broke the rule. A step that
 * dropped none reports an empty list, not no list.
 */
function warnOfDroppedBlocks(part: HostedAiChatStreamPart): void {
  if (part.type !== "finish") return
  const dropped = part.providerMetadata?.anthropic?.inputTransformations
  if (Array.isArray(dropped) && dropped.length > 0) {
    log.warn("Claude dropped thinking blocks: the conversation's history was changed", { dropped })
  }
}

/**
 * A Built-in AI model as an AI SDK language model: each `doStream` is one
 * `hostedAi.chat.streamStep`, a single model call on the server. The tool
 * loop around it runs here, in `startChatTurn`, one AI SDK step at a time, as
 * it does around the user's own providers, so both kinds share one loop. The
 * prompt and the stream are the AI SDK's own provider-level shapes on both
 * sides, so they pass through; what a provider attached to a part of its
 * answer (`providerMetadata`, such as a thinking signature) comes back from
 * the AI SDK as that part's `providerOptions` and goes back to the server
 * unchanged.
 */
export function createHostedChatModel(options: {
  providerId: string
  /** The model, its tier and the reasoning level, read once for the turn so every step sends the same. */
  request: HostedModelRequest
  /** The same for every step of a conversation: the server tries the provider that answered last first. */
  conversationId: string
}): LanguageModelV4 {
  const { providerId, conversationId } = options
  const { fields, errorContext } = options.request
  return {
    specificationVersion: "v4",
    provider: "read-frog",
    modelId: providerId,
    supportedUrls: {},
    doGenerate() {
      throw new BackgroundStreamError("invalid_request", "Built-in AI Chat only streams")
    },
    async doStream(call): Promise<StreamResult> {
      const requestId = getRandomUUID()
      const messages = call.prompt.map(toHostedMessage)
      const input = HostedAiChatStepInputSchema.safeParse({
        ...fields,
        requestId,
        conversationId,
        messages,
        ...(call.tools?.length && { tools: toHostedTools(call.tools) }),
        ...(call.toolChoice && { toolChoice: call.toolChoice }),
        ...(call.maxOutputTokens !== undefined && { maxOutputTokens: call.maxOutputTokens }),
        ...((await isAnalyticsEnabled()) && {
          diagnostics: { clientVersion: EXTENSION_VERSION, meta: { v: 1 } },
        }),
      } satisfies HostedAiChatStepInput)
      if (!input.success) {
        if (input.error.issues.some((issue) => isImageIssue(messages, issue.path))) {
          throw new ChatImagesRefusedError({ cause: input.error })
        }
        // A limit on the conversation's size, as opposed to a malformed step or
        // tools that are too many or too large, which no compaction would fix.
        const tooLarge = input.error.issues.find(
          (issue) =>
            (issue.code === "too_big" || issue.code === "custom") &&
            issue.path[0] !== "tools" &&
            issue.path[0] !== "toolChoice",
        )
        throw tooLarge
          ? new ChatContextOverflowError(tooLarge.message)
          : new BackgroundStreamError("invalid_request", "Invalid hosted AI request", {
              cause: input.error,
            })
      }

      const fail = (error: unknown) =>
        withBuiltInAiRequestId(
          toStepTooLarge(error) ?? normalizeHostedAiError(error, errorContext),
          requestId,
        )

      let parts: AsyncIterator<HostedAiChatStreamPart>
      try {
        parts = (
          await backgroundOrpcClient.hostedAi.chat.streamStep(input.data, {
            signal: call.abortSignal,
          })
        )[Symbol.asyncIterator]()
      } catch (error) {
        throw fail(error)
      }

      // The server sends the step's finish when the model is done, and ends
      // the stream once the step is settled. The AI SDK runs the step's tools
      // on the finish, so it is held back until the stream has ended: a
      // failure in between then fails the step before a tool has run. Passed
      // on at once, the note was saved, the step failed and was not kept, and
      // trying again saved the note a second time.
      let finish: StreamPart | null = null
      return {
        stream: new ReadableStream<StreamPart>({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] })
          },
          async pull(controller) {
            try {
              for (;;) {
                const next = await parts.next()
                if (next.done) {
                  // A stream that ended as if whole, and is not: what came is
                  // part of an answer. Closed here, the AI SDK would end the
                  // step as a finished one.
                  if (!finish) throw new ChatAnswerCutOffError("the stream ended with no finish")
                  controller.enqueue(finish)
                  controller.close()
                  return
                }
                warnOfDroppedBlocks(next.value)
                const part = toStreamPart(next.value)
                if (part?.type === "finish") {
                  finish = part
                } else if (part) {
                  controller.enqueue(part)
                  return
                }
              }
            } catch (error) {
              controller.error(fail(error))
            }
          },
          async cancel() {
            await parts.return?.()
          },
        }),
      }
    },
  }
}
