import type { BatchFormat } from "./batch-format"
import type { PromptTokenReplacement } from "./prompt-parts"
import type { TranslatePromptOptions, TranslatePromptResult } from "./translate"
import type { SubtitlePromptContext } from "@/types/content"
import { getLocalConfig } from "@/utils/config/storage"
import { resolveGlossaryTerms } from "@/utils/glossary/active-matcher"
import { renderGlossaryPromptBlock } from "@/utils/glossary/prompt"
import { DEFAULT_CONFIG } from "../constants/config"
import {
  BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS,
  DEFAULT_TRANSLATE_PROMPT_ID,
  getTokenCellText,
  SUBTITLE_INPUT,
  SUBTITLE_TARGET_LANGUAGE,
  SUBTITLE_WEB_DESCRIPTION,
  SUBTITLE_WEB_TITLE,
  VIDEO_SUMMARY,
} from "../constants/prompt"
import { NUMBERED_BATCH_FORMAT } from "./batch-format"
import { joinInstructions, joinPromptSections } from "./instructions"
import { replacePromptTokens } from "./prompt-parts"
import {
  getContextTokenReplacement,
  getPromptTemplateParts,
  hasToken,
  prependRequestBlocks,
  renderSystemPromptBlocks,
} from "./translate"

/**
 * Subtitle batches number their cues: see NUMBERED_BATCH_TRANSLATE_PROMPT for
 * why. The subtitle queue joins and splits with the same format.
 */
export const SUBTITLE_BATCH_FORMAT: BatchFormat = NUMBERED_BATCH_FORMAT

export async function getSubtitlesTranslatePrompt(
  targetLang: string,
  input: string,
  options?: TranslatePromptOptions<SubtitlePromptContext>,
): Promise<TranslatePromptResult> {
  const config = (await getLocalConfig()) ?? DEFAULT_CONFIG
  const customPromptsConfig = config.videoSubtitles.customPromptsConfig
  const { patterns, promptId } = customPromptsConfig

  const resolvedPromptId = promptId || DEFAULT_TRANSLATE_PROMPT_ID
  const builtInPrompt = Object.hasOwn(BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS, resolvedPromptId)
    ? BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS[
        resolvedPromptId as keyof typeof BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS
      ]
    : undefined
  const customPrompt = patterns.find((pattern) => pattern.id === resolvedPromptId)
  const selectedPrompt =
    builtInPrompt ??
    customPrompt ??
    BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS[DEFAULT_TRANSLATE_PROMPT_ID]

  const template = getPromptTemplateParts(
    builtInPrompt ??
      (customPrompt ? undefined : BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS[DEFAULT_TRANSLATE_PROMPT_ID]),
    selectedPrompt,
  )

  // For batch mode, the numbered batch rules follow the template's rules, ahead
  // of the video's metadata, as in the page builder.
  const rules = options?.isBatch
    ? joinPromptSections(template.rules, SUBTITLE_BATCH_FORMAT.prompt)
    : template.rules

  const context = options?.context
  const summary = getContextTokenReplacement(
    VIDEO_SUMMARY,
    context?.videoSummary,
    "No summary available",
  )
  const replacements: PromptTokenReplacement[] = [
    { token: getTokenCellText(SUBTITLE_TARGET_LANGUAGE), value: targetLang },
    { token: getTokenCellText(SUBTITLE_INPUT), value: input, part: "content" },
    getContextTokenReplacement(SUBTITLE_WEB_TITLE, context?.webTitle, "No title available"),
    getContextTokenReplacement(
      SUBTITLE_WEB_DESCRIPTION,
      context?.webDescription,
      "No description available",
    ),
    summary,
  ]

  // Same contract as the page-translation builder: the glossary block goes in
  // the user message, after token replacement so a term cannot rewrite the
  // prompt around it, and is left out entirely when nothing matched so the
  // prompt — which subtitles also fold into their cache key
  // (`buildSubtitleHashComponents`) — stays identical for a user whose
  // glossary missed this cue.
  const system = renderSystemPromptBlocks([rules, template.metadata], replacements)
  const user = replacePromptTokens(template.prompt, replacements)
  const glossaryTerms =
    options?.glossaryTerms ??
    (await resolveGlossaryTerms(input, config.glossary.enabled, config.language.targetCode)).terms
  return {
    systemPromptBlocks: system.blocks,
    systemPrompt: joinInstructions(system.blocks),
    prompt: prependRequestBlocks(user.text, [renderGlossaryPromptBlock(glossaryTerms)]),
    diagnostics: {
      contextChars: system.contextChars + user.contextChars,
      contentChars: system.contentChars + user.contentChars,
      customPrompt: builtInPrompt === undefined && customPrompt !== undefined,
      smartContext: summary.part === "context" && hasToken(selectedPrompt, summary.token),
      glossaryTerms: glossaryTerms.length,
      selectionContext: false,
    },
  }
}
