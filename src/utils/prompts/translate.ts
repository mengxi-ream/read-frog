import type { BatchFormat } from "./batch-format"
import type { PromptPartChars, PromptTokenReplacement } from "./prompt-parts"
import type { Config } from "@/types/config/config"
import type { WebPagePromptContext } from "@/types/content"
import type { MatchedTerm } from "@/utils/glossary/types"
import type { SelectionPromptContext } from "@/utils/prompts/selection-context"
import { getLocalConfig } from "@/utils/config/storage"
import { resolveGlossaryTerms } from "@/utils/glossary/active-matcher"
import { appendGlossaryToSystemPrompt } from "@/utils/glossary/prompt"
import {
  HTML_ATTRIBUTE_MARKER,
  parseHtmlAttributeMarkers,
} from "@/utils/host/translate/html-attribute-markers"
import {
  hasInlineAtomTokens,
  INLINE_ATOM_TOKEN_SYSTEM_PROMPT,
} from "@/utils/host/translate/inline-atom-tokens"
import {
  appendSelectionContextToSystemPrompt,
  getSelectionContextPassage,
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
import { replacePromptTokens } from "./prompt-parts"

/**
 * Page batches keep `%%` lines between paragraphs; subtitles number theirs
 * (see NUMBERED_BATCH_TRANSLATE_PROMPT). The page queue joins and splits with
 * the same format, and the protected marker rules below name its separator.
 */
export const PAGE_BATCH_FORMAT: BatchFormat = SEPARATED_BATCH_FORMAT

const HTML_ATTRIBUTE_MARKER_SYSTEM_PROMPT = `## Protected HTML Marker Rules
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
  systemPrompt: string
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

  let { systemPrompt, prompt } = selectedPrompt

  // For batch mode, append batch rules to system prompt. The batch block is the
  // `%%` one (subtitles use the numbered block instead) — the marker appears only
  // in the sentinel rule that follows, never inside the format example (see
  // DEFAULT_SENTINEL_TRANSLATE_PROMPT).
  // The sentinel rule is appended ONLY here: batch prompts are built exclusively
  // for the background translation pipeline, whose results all return through
  // translateTextCore where the sentinel is mapped — the selection-toolbar
  // streaming path never sees this instruction and can never render the marker raw.
  if (options?.isBatch) {
    systemPrompt = `${systemPrompt}

${PAGE_BATCH_FORMAT.prompt}

${DEFAULT_SENTINEL_TRANSLATE_PROMPT}`
  }

  if (parseHtmlAttributeMarkers(input).length > 0) {
    systemPrompt = `${systemPrompt}

${HTML_ATTRIBUTE_MARKER_SYSTEM_PROMPT}`
  }

  // Inline-atom placeholders ({{n}}) stand for formulas cloned back after
  // translation. The rule is appended only when the input carries one, so the
  // system prompt — and with it the LLM cache hash — is untouched otherwise.
  if (hasInlineAtomTokens(input)) {
    systemPrompt = `${systemPrompt}

${INLINE_ATOM_TOKEN_SYSTEM_PROMPT}`
  }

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
  const system = replacePromptTokens(systemPrompt, replacements)
  const user = replacePromptTokens(prompt, replacements)
  const glossaryTerms = options?.glossaryTerms ?? []
  const passage = getSelectionContextPassage(options?.selectionContext)

  // The glossary block is appended AFTER token replacement, and that ordering is
  // load-bearing: a term is arbitrary user text that may contain a `{{input}}`-
  // shaped substring, and assembling it earlier would let a user's own glossary
  // rewrite the prompt around it. `renderGlossaryPromptBlock` returns null when
  // nothing matched, so a user whose glossary missed this paragraph produces a
  // prompt byte-identical to a user with no glossary — merely owning a glossary
  // must not orphan the cache.
  // The passage block follows the glossary block for the same reason, and
  // `appendSelectionContextToSystemPrompt` likewise returns its input
  // byte-identical when there is no passage.
  return {
    systemPrompt: appendSelectionContextToSystemPrompt(
      appendGlossaryToSystemPrompt(system.text, glossaryTerms),
      options?.selectionContext,
    ),
    prompt: user.text,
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
