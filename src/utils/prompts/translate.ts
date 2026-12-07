import type { BuiltInTranslatePrompt } from "../constants/prompt"
import type { BatchFormat } from "./batch-format"
import type { InstructionBlocks } from "./instructions"
import type { PromptPartChars, PromptTokenReplacement } from "./prompt-parts"
import type { Config } from "@/types/config/config"
import type { WebPagePromptContext } from "@/types/content"
import type { MatchedTerm } from "@/utils/glossary/types"
import type { SelectionPromptContext } from "@/utils/prompts/selection-context"
import { getLocalConfig } from "@/utils/config/storage"
import { resolveGlossaryTerms } from "@/utils/glossary/active-matcher"
import { renderGlossaryPromptBlock } from "@/utils/glossary/prompt"
import {
  HTML_ATTRIBUTE_MARKER,
  parseHtmlAttributeMarkers,
} from "@/utils/host/translate/html-attribute-markers"
import {
  hasInlineAtomTokens,
  INLINE_ATOM_TOKEN_RULES,
} from "@/utils/host/translate/inline-atom-tokens"
import {
  getSelectionContextPassage,
  renderSelectionContextPromptBlock,
} from "@/utils/prompts/selection-context"
import { DEFAULT_CONFIG } from "../constants/config"
import {
  BATCH_SEPARATOR,
  BUILT_IN_PAGE_TRANSLATE_PROMPTS,
  DEFAULT_SENTINEL_TRANSLATE_PROMPT,
  DEFAULT_TRANSLATE_PROMPT_ID,
  getTokenCellText,
  INPUT,
  TARGET_LANGUAGE,
  WEB_CONTENT,
  WEB_DESCRIPTION,
  WEB_SUMMARY,
  WEB_TITLE,
} from "../constants/prompt"
import { SEPARATED_BATCH_FORMAT } from "./batch-format"
import { joinInstructions, joinPromptSections } from "./instructions"
import { replacePromptTokens, sumPromptPartChars } from "./prompt-parts"

/**
 * Page batches keep `%%` lines between paragraphs; subtitles number theirs
 * (see NUMBERED_BATCH_TRANSLATE_PROMPT). The page queue joins and splits with
 * the same format, and the protected marker rules below name its separator.
 */
export const PAGE_BATCH_FORMAT: BatchFormat = SEPARATED_BATCH_FORMAT

const HTML_ATTRIBUTE_MARKER_RULES = `## Protected HTML Marker Rules
These mandatory rules override any conflicting instructions above:
1. Within each input segment (segments are separated by a standalone ${BATCH_SEPARATOR} line when present), preserve every \`${HTML_ATTRIBUTE_MARKER}\` attribute occurrence and its value exactly once in that segment's output.
2. Never add, remove, change, duplicate, rename, renumber, or move a marker to another segment.
3. Keep each marker on its original HTML element.
4. The HTML element carrying a marker may move within its segment to follow the target-language word order.`

export interface TranslatePromptOptions<TContext = unknown> {
  isBatch?: boolean
  context?: TContext
  /**
   * Glossary entries the caller found in `input`. Only matched terms are ever
   * passed: the whole list would put every term in every request and, because
   * the finished prompt is the translation cache key
   * (host/translate/translate-text.ts:146), would orphan every cached paragraph
   * on any glossary edit.
   */
  glossaryTerms?: readonly MatchedTerm[]
  /**
   * The paragraph(s) the input was selected from. Only the selection paths
   * pass it; page translation never does, so its prompts, and the cache keys
   * taken over them, do not change.
   */
  selectionContext?: SelectionPromptContext
}

export interface TranslatePromptResult {
  /**
   * The system prompt in cache order (see `InstructionBlocks`): first the rules,
   * with a batch's rules after them, which are the same for every request into
   * one language; then, for a built-in prompt, the page's title and summary.
   * A custom prompt's own system prompt is one block, since where its tokens sit
   * is the user's to say, and the rules only some requests need follow it as one
   * more block, with no cache mark (see `placeRequestBlocks`).
   */
  systemPromptBlocks: InstructionBlocks
  /** `systemPromptBlocks` joined, as the API joins them: what a cache key covers. */
  systemPrompt: string
  /**
   * The user message: the template's own prompt with the text to translate,
   * after, for a built-in prompt, the rules only some requests need (see
   * `placeRequestBlocks`).
   */
  prompt: string
  /** What the prompt carries, for a Built-in AI request's diagnostics. */
  diagnostics: TranslatePromptDiagnostics
}

export interface TranslatePromptDiagnostics extends PromptPartChars {
  customPrompt: boolean
  /** A summary of the page or the video is in the prompt, not just switched on. */
  smartContext: boolean
  glossaryTerms: number
  selectionContext: boolean
}

/**
 * A context token's replacement: the page's own value, which is context, or
 * when it has none the stand-in, which is part of the instructions.
 */
export function getContextTokenReplacement(
  token: string,
  value: string | null | undefined,
  fallback: string,
): PromptTokenReplacement {
  const given = typeof value === "string" && value.trim() !== ""
  return given
    ? { token: getTokenCellText(token), value, part: "context" }
    : { token: getTokenCellText(token), value: fallback }
}

/**
 * A prompt template's three parts in send order: the rules, the metadata of the
 * page or video, and the user message. A built-in prompt keeps them apart (see
 * `BuiltInTranslatePrompt`). A custom prompt's system prompt stays whole as its
 * rules: the user wrote it in one piece and may have put a page's title in the
 * middle of it, and moving our batch rules into it could let the user's later
 * text override them.
 */
export function getPromptTemplateParts(
  builtInPrompt: BuiltInTranslatePrompt | undefined,
  selectedPrompt: { systemPrompt: string; prompt: string },
): { rules: string; metadata: string; prompt: string; builtIn: boolean } {
  return builtInPrompt
    ? {
        rules: builtInPrompt.rules,
        metadata: builtInPrompt.metadata,
        prompt: builtInPrompt.prompt,
        builtIn: true,
      }
    : {
        rules: selectedPrompt.systemPrompt,
        metadata: "",
        prompt: selectedPrompt.prompt,
        builtIn: false,
      }
}

/**
 * The system prompt's blocks with their tokens replaced, an empty one left out,
 * and how many of their characters are context and content. A block the text to
 * translate went into (a custom system prompt with `{{input}}`) changes with
 * every request, so it goes without a cache mark (`UncachedInstructionBlock`).
 */
export function renderSystemPromptBlocks(
  blocks: readonly string[],
  replacements: readonly PromptTokenReplacement[],
): PromptPartChars & { blocks: InstructionBlocks } {
  const rendered = blocks.map((block) => replacePromptTokens(block, replacements))
  return {
    blocks: rendered
      .filter((block) => block.text.trim() !== "")
      .map((block) =>
        block.contentChars > 0 ? { text: block.text, cache: false as const } : block.text,
      ),
    ...sumPromptPartChars(rendered),
  }
}

/**
 * The finished prompt, with the blocks that only some requests carry (the
 * protected marker and placeholder rules, the glossary, a selection's passage)
 * in their place.
 *
 * For a built-in template they go in the user message, ahead of its
 * "Translate to …:" line, which marks where the text to translate starts. That
 * is after the whole system prompt, which is what a prompt cache reuses: in it,
 * a block one batch has and the next lacks would end the match for everything
 * after it.
 *
 * A custom template promises no such line: its user message is often the bare
 * text (`{{input}}`), which after the blocks would read as their last line, and
 * a selection as the end of its passage. So for a custom template they go at the
 * end of the system prompt, as its last block. That also keeps a custom prompt
 * with an empty system prompt from sending no instructions, which Built-in AI
 * refuses. The glossary terms and the passage in that block change with nearly
 * every request, so it goes without a cache mark (`UncachedInstructionBlock`).
 *
 * A null block is left out, so a request without it is byte-identical to one
 * built before the block existed. That is load-bearing, because the finished
 * prompt is part of the translation cache key
 * (host/translate/translate-text.ts): a user who owns a glossary that matched
 * nothing must get the same key as a user without one. Every builder places its
 * blocks here and nowhere else.
 */
export function placeRequestBlocks(
  template: { builtIn: boolean },
  systemPromptBlocks: InstructionBlocks,
  prompt: string,
  blocks: readonly (string | null)[],
): Pick<TranslatePromptResult, "systemPromptBlocks" | "systemPrompt" | "prompt"> {
  const requestBlock = joinPromptSections(...blocks)
  const system =
    template.builtIn || requestBlock === ""
      ? systemPromptBlocks
      : [...systemPromptBlocks, { text: requestBlock, cache: false as const }]
  return {
    systemPromptBlocks: system,
    systemPrompt: joinInstructions(system),
    prompt: template.builtIn ? joinPromptSections(requestBlock, prompt) : prompt,
  }
}

export function getTranslatePromptFromConfig(
  translateConfig: Pick<Config["pageTranslation"], "customPromptsConfig">,
  targetLang: string,
  input: string,
  options?: TranslatePromptOptions<WebPagePromptContext>,
): TranslatePromptResult {
  const customPromptsConfig = translateConfig.customPromptsConfig
  const { patterns, promptId } = customPromptsConfig

  const resolvedPromptId = promptId || DEFAULT_TRANSLATE_PROMPT_ID
  const builtInPrompt = Object.hasOwn(BUILT_IN_PAGE_TRANSLATE_PROMPTS, resolvedPromptId)
    ? BUILT_IN_PAGE_TRANSLATE_PROMPTS[
        resolvedPromptId as keyof typeof BUILT_IN_PAGE_TRANSLATE_PROMPTS
      ]
    : undefined
  const customPrompt = patterns.find((pattern) => pattern.id === resolvedPromptId)
  const selectedPrompt =
    builtInPrompt ?? customPrompt ?? BUILT_IN_PAGE_TRANSLATE_PROMPTS[DEFAULT_TRANSLATE_PROMPT_ID]
  const template = getPromptTemplateParts(
    builtInPrompt ??
      (customPrompt ? undefined : BUILT_IN_PAGE_TRANSLATE_PROMPTS[DEFAULT_TRANSLATE_PROMPT_ID]),
    selectedPrompt,
  )

  // A batch's rules follow the template's rules, ahead of the page's metadata,
  // so the first block is the same for every batch into one language. The batch
  // block is the `%%` one (subtitles use the numbered block instead) — the
  // marker appears only in the sentinel rule that follows, never inside the
  // format example (see DEFAULT_SENTINEL_TRANSLATE_PROMPT).
  // The sentinel rule is added ONLY here: batch prompts are built exclusively
  // for the background translation pipeline, whose results all return through
  // translateTextCore where the sentinel is mapped — the selection-toolbar
  // streaming path never sees this instruction and can never render the marker raw.
  const rules = options?.isBatch
    ? joinPromptSections(
        template.rules,
        PAGE_BATCH_FORMAT.prompt,
        DEFAULT_SENTINEL_TRANSLATE_PROMPT,
      )
    : template.rules

  const context = options?.context
  const summary = getContextTokenReplacement(
    WEB_SUMMARY,
    context?.webSummary,
    "No summary available",
  )
  const replacements: PromptTokenReplacement[] = [
    { token: getTokenCellText(TARGET_LANGUAGE), value: targetLang },
    { token: getTokenCellText(INPUT), value: input, part: "content" },
    getContextTokenReplacement(WEB_TITLE, context?.webTitle, "No title available"),
    getContextTokenReplacement(
      WEB_DESCRIPTION,
      context?.webDescription,
      "No description available",
    ),
    getContextTokenReplacement(WEB_CONTENT, context?.webContent, "No content available"),
    summary,
  ]
  const system = renderSystemPromptBlocks([rules, template.metadata], replacements)
  const user = replacePromptTokens(template.prompt, replacements)
  const glossaryTerms = options?.glossaryTerms ?? []
  const passage = getSelectionContextPassage(options?.selectionContext)

  // The request's own blocks are added AFTER token replacement, and that
  // ordering is load-bearing: a glossary term or a passage is arbitrary user
  // or page text that may contain a `{{input}}`-shaped substring, and adding it
  // earlier would let it rewrite the prompt around it.
  // The marker rules are added only when the input carries a marker, and the
  // placeholder rules ({{n}} stands for a formula cloned back after
  // translation) only when it carries a placeholder.
  return {
    ...placeRequestBlocks(template, system.blocks, user.text, [
      parseHtmlAttributeMarkers(input).length > 0 ? HTML_ATTRIBUTE_MARKER_RULES : null,
      hasInlineAtomTokens(input) ? INLINE_ATOM_TOKEN_RULES : null,
      renderGlossaryPromptBlock(glossaryTerms),
      renderSelectionContextPromptBlock(options?.selectionContext),
    ]),
    diagnostics: {
      contextChars: system.contextChars + user.contextChars + (passage?.length ?? 0),
      contentChars: system.contentChars + user.contentChars,
      customPrompt: builtInPrompt === undefined && customPrompt !== undefined,
      smartContext: summary.part === "context" && hasToken(selectedPrompt, summary.token),
      glossaryTerms: glossaryTerms.length,
      selectionContext: passage !== null,
    },
  }
}

export function hasToken(
  template: { systemPrompt: string; prompt: string },
  tokenCell: string,
): boolean {
  return template.systemPrompt.includes(tokenCell) || template.prompt.includes(tokenCell)
}

export async function getTranslatePrompt(
  targetLang: string,
  input: string,
  options?: TranslatePromptOptions<WebPagePromptContext>,
): Promise<TranslatePromptResult> {
  const config = (await getLocalConfig()) ?? DEFAULT_CONFIG
  // Resolved here rather than at each call site so both prompt builds agree: the
  // content script builds one to derive the cache key
  // (host/translate/translate-text.ts:142) and the background builds another for
  // the actual request. Matching is a pure function of (text, entries), so the
  // two agree as long as they see the same glossary revision. A caller that
  // already matched — the batch pipeline, which unions terms across a batch —
  // passes its own and skips this.
  const glossaryTerms =
    options?.glossaryTerms ??
    (await resolveGlossaryTerms(input, config.glossary.enabled, config.language.targetCode)).terms
  return getTranslatePromptFromConfig(config.pageTranslation, targetLang, input, {
    ...options,
    glossaryTerms,
  })
}
