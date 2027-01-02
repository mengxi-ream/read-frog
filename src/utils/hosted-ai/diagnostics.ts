import type { HostedAiFeature, HostedAiRequestDiagnostics } from "@read-frog/api-contract"
import type { z } from "zod"
import type { HostedAiTextStreamRoute } from "@/types/background-stream"
import type { PromptInstructions } from "@/utils/prompts/instructions"
import type { PromptPartChars } from "@/utils/prompts/prompt-parts"
import type { TranslatePromptDiagnostics } from "@/utils/prompts/translate"
import {
  HOSTED_AI_REQUEST_META_SCHEMAS,
  HostedAiRequestDiagnosticsSchema,
} from "@read-frog/api-contract"
import { EXTENSION_VERSION } from "@/utils/constants/app"
import { createLogger } from "@/utils/logging/logger"
import { isAnalyticsEnabled } from "@/utils/orpc/client-context"
import { joinInstructions, toHostedAiInstructions } from "@/utils/prompts/instructions"

const log = createLogger("hosted-ai/diagnostics")

type RequestMetaSchemas = typeof HOSTED_AI_REQUEST_META_SCHEMAS

/** `diagnostics.meta` in the shape of one of the features the extension calls. */
export type HostedAiRequestMeta = {
  [Feature in keyof RequestMetaSchemas]: z.infer<RequestMetaSchemas[Feature]>
}[keyof RequestMetaSchemas]

/**
 * What a Built-in AI request's prompt was made of, counted where the prompt is
 * built. The background completes it into the request's `diagnostics`.
 */
export interface BuiltInAiPromptDiagnostics extends PromptPartChars {
  meta: HostedAiRequestMeta
}

/**
 * The diagnostics of a translation built by the page or the subtitle translate
 * prompt, in the shape of the feature `route` bills. `units` is how many
 * paragraphs or cues the call carries. Nothing for the two routes that never
 * run a translate prompt, nor when the prompt reported nothing: the queue takes
 * its prompt from whichever resolver it was given.
 */
export function getTranslationDiagnostics(
  route: HostedAiTextStreamRoute,
  prompt: TranslatePromptDiagnostics | undefined,
  units: number,
): BuiltInAiPromptDiagnostics | undefined {
  if (!prompt) return undefined
  const meta = getTranslationMeta(route, prompt, units)
  return meta && { contextChars: prompt.contextChars, contentChars: prompt.contentChars, meta }
}

function getTranslationMeta(
  route: HostedAiTextStreamRoute,
  prompt: TranslatePromptDiagnostics,
  units: number,
): HostedAiRequestMeta | undefined {
  const { smartContext, customPrompt, glossaryTerms, selectionContext } = prompt
  const settings = { smartContext, customPrompt, glossaryTerms }
  switch (route) {
    case "pageTranslation":
      return { v: 1, task: "translate", segments: units, ...settings }
    case "selectionTranslation":
      return { v: 1, task: "translate", ...settings, selectionContext }
    case "inputTranslation":
      return { v: 1, task: "translate", ...settings }
    case "videoSubtitles":
      return { v: 1, task: "translate", cues: units, ...settings }
    default:
      return undefined
  }
}

/** How long the instructions are as the API reads them: each part trimmed, then joined. */
function trimmedInstructionChars(instructions: PromptInstructions): number {
  const parts = toHostedAiInstructions(instructions) ?? ""
  return typeof parts === "string"
    ? parts.trim().length
    : joinInstructions(parts.map((part) => part.trim())).length
}

/**
 * The `diagnostics` a Built-in AI request carries: what its prompt was made of,
 * with the extension's version and the instruction count added. None while the
 * user's Analytics setting is off (the switch the client-context header follows
 * too), and none when building them fails, so they never cost a request its
 * answer.
 */
export async function buildHostedAiDiagnostics(
  feature: HostedAiFeature,
  request: {
    instructions?: PromptInstructions
    prompt?: string
    diagnostics?: BuiltInAiPromptDiagnostics
  },
): Promise<HostedAiRequestDiagnostics | undefined> {
  const { diagnostics } = request
  if (!diagnostics) return undefined
  try {
    if (!(await isAnalyticsEnabled())) return undefined

    const { contextChars, contentChars, meta } = diagnostics
    // The API trims the prompt and each instruction part: the instructions are
    // the rest of what it gets.
    const sentChars =
      trimmedInstructionChars(request.instructions ?? "") + (request.prompt ?? "").trim().length
    const metaSchema =
      feature === "pdfTranslation" ||
      feature === "mangaTranslation" ||
      feature === "imageTranslation"
        ? undefined
        : HOSTED_AI_REQUEST_META_SCHEMAS[feature]
    const parsedMeta = metaSchema?.safeParse(meta)
    // The API drops a field that does not parse instead of failing the call.
    // From this client one is a bug, so the request goes without any.
    const parsed = HostedAiRequestDiagnosticsSchema.required().safeParse({
      clientVersion: EXTENSION_VERSION,
      instructionChars: Math.max(0, sentChars - contextChars - contentChars),
      contextChars,
      contentChars,
      meta: parsedMeta?.success ? parsedMeta.data : undefined,
    })
    if (!parsed.success) {
      log.warn("Left out Built-in AI diagnostics that do not parse", { feature, diagnostics })
      return undefined
    }
    return parsed.data
  } catch (error) {
    log.warn("Left out Built-in AI diagnostics that failed to build", { feature, error })
    return undefined
  }
}
