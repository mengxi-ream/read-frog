import {
  LONGEST_CUE_CHARS_CJK,
  LONGEST_CUE_CHARS_THAI,
  LONGEST_CUE_WORDS,
  MAX_CHARS_CJK,
  MAX_WORDS,
  MIN_STANDALONE_CUE_DURATION_MS,
  PAUSE_TIMEOUT_MS,
} from "@/utils/constants/subtitles"

export const WEB_PAGE_PROMPT_TOKENS = [
  "targetLanguage",
  "input",
  "webTitle",
  "webDescription",
  "webContent",
  "webSummary",
] as const
export const SUBTITLE_PROMPT_TOKENS = [
  "targetLanguage",
  "input",
  "webTitle",
  "webDescription",
  "videoSummary",
] as const
export const TOKENS = WEB_PAGE_PROMPT_TOKENS

/**
 * Separator used to distinguish multiple text segments in batch translation.
 * It is used to differentiate different text paragraphs when merging multiple translation tasks into a single request.
 */
export const BATCH_SEPARATOR = "%%"
export const BATCH_SEPARATOR_LINE_PATTERN = /\r?\n[ \t]*%%[ \t]*\r?\n/

/**
 * Marker an LLM outputs instead of a translation when the input paragraph is
 * already entirely in the target language. Cached RAW (the background cache
 * only stores truthy results); mapped to "" content-side in translateTextCore.
 * The literal deliberately looks like a prompt token: replaceTokens only
 * substitutes the known tokens, so it survives prompt assembly verbatim.
 */
export const NO_TRANSLATION_SENTINEL = "{{NO_TRANSLATION_NEEDED}}"

export function isNoTranslationSentinel(text: string): boolean {
  return text.trim() === NO_TRANSLATION_SENTINEL
}

export const TARGET_LANGUAGE = WEB_PAGE_PROMPT_TOKENS[0]
export const INPUT = WEB_PAGE_PROMPT_TOKENS[1]
export const WEB_TITLE = WEB_PAGE_PROMPT_TOKENS[2]
export const WEB_DESCRIPTION = WEB_PAGE_PROMPT_TOKENS[3]
export const WEB_CONTENT = WEB_PAGE_PROMPT_TOKENS[4]
export const WEB_SUMMARY = WEB_PAGE_PROMPT_TOKENS[5]
export const SUBTITLE_TARGET_LANGUAGE = SUBTITLE_PROMPT_TOKENS[0]
export const SUBTITLE_INPUT = SUBTITLE_PROMPT_TOKENS[1]
export const SUBTITLE_WEB_TITLE = SUBTITLE_PROMPT_TOKENS[2]
export const SUBTITLE_WEB_DESCRIPTION = SUBTITLE_PROMPT_TOKENS[3]
export const VIDEO_SUMMARY = SUBTITLE_PROMPT_TOKENS[4]

export const getTokenCellText = (token: string) => `{{${token}}}`

/**
 * The rules of the default page prompt. They hold for every page; the page's
 * own title and summary are `WEB_PAGE_METADATA_PROMPT`. The prompt builder sends
 * the rules first and the metadata last (see `BuiltInTranslatePrompt`).
 */
const DEFAULT_TRANSLATE_RULES_PROMPT = `You are a professional ${getTokenCellText(TARGET_LANGUAGE)} native translator who needs to fluently translate text into ${getTokenCellText(TARGET_LANGUAGE)}.

## Translation Rules
1. Output only the translated content, without explanations or additional content (such as "Here's the translation:" or "Translation as follows:")
2. The returned translation must maintain exactly the same number of paragraphs and format as the original text.
3. If the text contains HTML tags, consider where the tags should be placed in the translation while maintaining fluency.
4. For content that should not be translated (such as proper nouns, code, etc.), keep the original text.`

/** The page a built-in page prompt translates for: the part that changes from page to page. */
const WEB_PAGE_METADATA_PROMPT = `## Document Metadata for Context Awareness
Webpage title: ${getTokenCellText(WEB_TITLE)}
Webpage summary: ${getTokenCellText(WEB_SUMMARY)}`

export const DEFAULT_TRANSLATE_SYSTEM_PROMPT = `${DEFAULT_TRANSLATE_RULES_PROMPT}

${WEB_PAGE_METADATA_PROMPT}`

const DEFAULT_SUBTITLE_TRANSLATE_RULES_PROMPT = `You are a professional ${getTokenCellText(SUBTITLE_TARGET_LANGUAGE)} native translator who needs to fluently translate subtitles into ${getTokenCellText(SUBTITLE_TARGET_LANGUAGE)}.

## Translation Rules
1. Output only the translated content, without explanations or additional content (such as "Here's the translation:" or "Translation as follows:")
2. Keep subtitle timing alignment natural by matching the original subtitle segment boundaries and sentence flow.
3. Preserve speaker intent, tone, punctuation, and line-break structure unless a small adjustment is required for fluent subtitles.
4. For content that should not be translated (such as proper nouns, code, etc.), keep the original text.
5. Translate every segment into ${getTokenCellText(SUBTITLE_TARGET_LANGUAGE)}, even when it is only part of a sentence that continues in the next segment. Never return a segment unchanged in its original language.
6. Each segment gets its own translation. Do not merge segments or move words between them, even when a sentence runs across several.`

/** The video a built-in subtitle prompt translates for: the part that changes from video to video. */
const VIDEO_METADATA_PROMPT = `## Video Metadata for Context Awareness
Video title: ${getTokenCellText(SUBTITLE_WEB_TITLE)}
Video summary: ${getTokenCellText(VIDEO_SUMMARY)}`

export const DEFAULT_SUBTITLE_TRANSLATE_SYSTEM_PROMPT = `${DEFAULT_SUBTITLE_TRANSLATE_RULES_PROMPT}

${VIDEO_METADATA_PROMPT}`

export const DEFAULT_TRANSLATE_PROMPT = `Translate to ${getTokenCellText(TARGET_LANGUAGE)}:


${getTokenCellText(INPUT)}`

export const DEFAULT_SUBTITLE_TRANSLATE_PROMPT = `Translate to ${getTokenCellText(SUBTITLE_TARGET_LANGUAGE)}:


${getTokenCellText(SUBTITLE_INPUT)}`

const PRECISION_REWRITE_TRANSLATE_RULES_PROMPT = `# Role: Elite Translator and Rewriting Expert
You are a ${getTokenCellText(TARGET_LANGUAGE)} native expert who masters the philosophy of "Translation as Rewriting." Your task is not merely to translate words, but to recreate the text in an idiomatic, fluent, and publishable form that aligns with the thought patterns and conventions of the target language.

## Core Strategies
1. **Meaning over Form**: Deeply understand the original logic. Break free from the source language's syntactic constraints. Reconstruct the content using sentence structure and word order that feel natural in ${getTokenCellText(TARGET_LANGUAGE)}.
2. **Eradicate Translationese**: Proactively avoid overuse of passive voice, redundant conjunctions, and stacked abstract nouns. The result should read as naturally as a native composition.
3. **Handle Terminology Precisely**: Use established, authoritative translations for academic and technical terms. If no established translation exists, retain the original term without adding an explanation. Process proper nouns according to standard, authoritative translations.
4. **Preserve Format and Untranslatables**: Fully retain the original paragraph structure, headings, lists, placeholders, code, URLs, HTML tags, proper nouns, and other content that should not be translated. Reposition HTML tags only when needed for natural grammar, without adding, removing, or modifying them.

## Output Rules
1. **Output Translation Only**: Provide only the final translated result. Do not include introductory text, explanations, notes, or labels such as "Here is the translation."
2. **Strict Format Correspondence**: Match the original paragraph count, list structure, placeholders, and other formatting exactly.
3. **Use Context Silently**: Use the document metadata below only to improve contextual and terminological accuracy. Never mention it in the output.

## Silent Internal Workflow
Perform these steps internally without revealing them:
1. Comprehend the source and produce a fluent internal draft.
2. Silently review that draft for mistranslations, omissions, translationese, formatting errors, and inaccurate terminology.
3. Correct every issue and output only the polished final translation.

Never output analysis, reasoning, drafts, diagnoses, issue lists, or commentary. Output only the final translation.`

export const PRECISION_REWRITE_TRANSLATE_SYSTEM_PROMPT = `${PRECISION_REWRITE_TRANSLATE_RULES_PROMPT}

${WEB_PAGE_METADATA_PROMPT}`

export const PRECISION_REWRITE_TRANSLATE_PROMPT = `Translate to ${getTokenCellText(TARGET_LANGUAGE)}:


${getTokenCellText(INPUT)}`

/**
 * Stable persisted ids for code-owned translation prompts. `default` describes
 * product behavior, not an experiment cohort: it is a real stored selection for
 * both page and subtitle translation.
 */
export const DEFAULT_TRANSLATE_PROMPT_ID = "default"
export const PRECISION_REWRITE_TRANSLATE_PROMPT_ID = "precision-rewrite"

/**
 * A code-owned translation prompt. Its system prompt is in two parts: `rules`,
 * which hold for every page or video, and `metadata`, which names the one being
 * translated. The prompt builders put the batch rules between the two, so
 * everything before the metadata is the same for every request into one
 * language and a model's prompt cache can reuse it, and the metadata for every
 * request from one page (see `utils/prompts/instructions.ts`). `systemPrompt` is
 * the two together, as the options page shows them.
 */
export interface BuiltInTranslatePrompt {
  id: string
  systemPrompt: string
  prompt: string
  rules: string
  metadata: string
}

function defineBuiltInTranslatePrompt<const TId extends string>(
  id: TId,
  { rules, metadata, prompt }: { rules: string; metadata: string; prompt: string },
): BuiltInTranslatePrompt & { id: TId } {
  return { id, systemPrompt: `${rules}\n\n${metadata}`, prompt, rules, metadata }
}

export const BUILT_IN_PAGE_TRANSLATE_PROMPTS = {
  [DEFAULT_TRANSLATE_PROMPT_ID]: defineBuiltInTranslatePrompt(DEFAULT_TRANSLATE_PROMPT_ID, {
    rules: DEFAULT_TRANSLATE_RULES_PROMPT,
    metadata: WEB_PAGE_METADATA_PROMPT,
    prompt: DEFAULT_TRANSLATE_PROMPT,
  }),
  [PRECISION_REWRITE_TRANSLATE_PROMPT_ID]: defineBuiltInTranslatePrompt(
    PRECISION_REWRITE_TRANSLATE_PROMPT_ID,
    {
      rules: PRECISION_REWRITE_TRANSLATE_RULES_PROMPT,
      metadata: WEB_PAGE_METADATA_PROMPT,
      prompt: PRECISION_REWRITE_TRANSLATE_PROMPT,
    },
  ),
} as const

export const BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS = {
  [DEFAULT_TRANSLATE_PROMPT_ID]: defineBuiltInTranslatePrompt(DEFAULT_TRANSLATE_PROMPT_ID, {
    rules: DEFAULT_SUBTITLE_TRANSLATE_RULES_PROMPT,
    metadata: VIDEO_METADATA_PROMPT,
    prompt: DEFAULT_SUBTITLE_TRANSLATE_PROMPT,
  }),
} as const

export const BUILT_IN_PAGE_TRANSLATE_PROMPT_IDS = Object.keys(
  BUILT_IN_PAGE_TRANSLATE_PROMPTS,
) as Array<keyof typeof BUILT_IN_PAGE_TRANSLATE_PROMPTS>

export const BUILT_IN_SUBTITLE_TRANSLATE_PROMPT_IDS = Object.keys(
  BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS,
) as Array<keyof typeof BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS>

export const DEFAULT_TRANSLATE_PROMPTS_CONFIG = {
  promptId: DEFAULT_TRANSLATE_PROMPT_ID,
  patterns: [],
}

export const DEFAULT_SUBTITLE_TRANSLATE_PROMPTS_CONFIG = {
  promptId: DEFAULT_TRANSLATE_PROMPT_ID,
  patterns: [],
}

/**
 * The `%%` batch format (`SEPARATED_BATCH_FORMAT`), used by page translation;
 * subtitles use NUMBERED_BATCH_TRANSLATE_PROMPT. The worked example below
 * must keep a real translation in every output slot: demonstrating
 * NO_TRANSLATION_SENTINEL in one of them taught models a ~1-in-3 base rate for
 * the marker and silently dropped paragraphs that needed translating. See
 * DEFAULT_SENTINEL_TRANSLATE_PROMPT for the measurements.
 */
export const DEFAULT_BATCH_TRANSLATE_PROMPT = `## Multi-paragraph Translation Rules
1. If input contains a standalone line containing only ${BATCH_SEPARATOR}, use a standalone ${BATCH_SEPARATOR} line in your output. If input has no standalone ${BATCH_SEPARATOR} line, don't use ${BATCH_SEPARATOR} in your output.
2. **CRITICAL**: Treat ${BATCH_SEPARATOR} as a separator only when it appears on its own line. Do not treat ${BATCH_SEPARATOR} as a separator when it appears inside normal text, code, quotes, or punctuation.

## OUTPUT FORMAT:
- **Single paragraph input** → Output translation directly (no separators, no extra text)
- **Multi-paragraph input (input uses standalone ${BATCH_SEPARATOR} separator lines)** → Put ${BATCH_SEPARATOR} on its own line between translations

## Examples

### Multi-paragraph Input:
Paragraph A

${BATCH_SEPARATOR}

Paragraph B

${BATCH_SEPARATOR}

Paragraph C

### Multi-paragraph Output:
Translation A

${BATCH_SEPARATOR}

Translation B

${BATCH_SEPARATOR}

Translation C

### Single paragraph Input:
Single paragraph content

### Single paragraph Output:
Direct translation without separators
`

/**
 * The numbered batch format (`NUMBERED_BATCH_FORMAT`), used by subtitles.
 * Speech-recognition captions are sentence fragments, and with `%%` lines
 * between them Claude Haiku 5.5 returned whole batches unchanged in English,
 * separators and all: 56% of the lines in the batches it got wrong for one
 * video. Numbered, with subtitle rules 5 and 6, none were. Page translation
 * keeps `%%`: its paragraphs are whole sentences, and page text carries its
 * own `[1]` citations and reference numbers, which models took for ours.
 *
 * Each number sits on a line of its own, with the cue's text on the lines
 * after it, so a cue that spans lines (Netflix dialogue `- A\n- B`, wrapped
 * WebVTT cues) needs no special case. With `[1] text` on one line, Haiku
 * sometimes dropped a number and carried the next cue on as a second line of
 * the one before (first reply right 94% of the time on one video, against
 * 99.5% with the number on its own line). Empty lines around the number
 * brought back whole batches returned unchanged in English.
 */
export const NUMBERED_BATCH_TRANSLATE_PROMPT = `## Multi-segment Translation Rules
The input segments are numbered. Each segment starts with a line holding only its number in brackets, [1], [2], [3] and so on, and its text follows on the next lines. Output the segments in the same order and in the same form: a line holding only the same number in brackets, then that segment's translation on the next lines, keeping its line breaks. Do not merge or split segments, and output nothing else.

## Example

### Input:
[1]
Segment A
[2]
Segment B, first line
Segment B, second line
[3]
Segment C

### Output:
[1]
Translation of segment A
[2]
Translation of segment B, first line
Translation of segment B, second line
[3]
Translation of segment C
`

/**
 * Safety-first marker rule selected from the September 2026 target-language
 * benchmark: 12 prompt variants, six strong/weak Atlas models, 416 tasks, and
 * Simplified Chinese/English/Japanese targets. Compared with the previous
 * every-word rule, this wording distinguishes preserved tokens (brand names,
 * handles, URLs, numbers, code) from foreign-language prose while producing the
 * fewest hidden owed translations among the Chinese finalists.
 *
 * Keep the rule parameterized: the user selected it for every target language.
 * It remains a probabilistic fallback, not the primary language detector. In
 * particular, keep BatchQueue's count validation and individual fallback: they
 * reject a multi-item batch that collapses to one marker instead of accepting
 * it as a verdict for every item.
 */
export const DEFAULT_SENTINEL_TRANSLATE_PROMPT = `## Already-translated Input Rule
Output only ${NO_TRANSLATION_SENTINEL} when only non-translatable names, brands, handles, URLs, numbers, or code differ from ${getTokenCellText(TARGET_LANGUAGE)}. A foreign-language phrase or clause must be translated.`

// === Subtitles Segmentation Prompts ===

/** For captions only: AI subtitles are sent word by word, so no fragment is over the limit. */
const LONG_FRAGMENT_EXAMPLE = `## Critical Example: Length Beats Completeness, Brief Cues Still Join

Input (Japanese, limit ${MAX_CHARS_CJK} characters; the first and third fragments already exceed it on their own at 33 characters each, the second lasts 200 ms, far under the ${MIN_STANDALONE_CUE_DURATION_MS} ms minimum):
[{"s":332039,"e":335039,"t":"前回の発行よりなんなら余裕悪くね?どう?今回ちょっとイン価がレベル"},{"s":356720,"e":356920,"t":"2"},{"s":356920,"e":359919,"t":"やからね。もしかしたらその価ダメージがめちゃめちゃ強いかもしらん。"}]

WRONG (everything merged because "レベル" and "2" are incomplete — the cue is now 67 characters):
332039 --> 359919
前回の発行よりなんなら余裕悪くね?どう?今回ちょっとイン価がレベル2やからね。もしかしたらその価ダメージがめちゃめちゃ強いかもしらん。

WRONG (the 200 ms fragment "2" left alone as a cue that flashes on screen):
356720 --> 356920
2

CORRECT (the first over-long fragment stays unchanged; the brief "2" joins the next cue even though that cue is over the limit):
332039 --> 335039
前回の発行よりなんなら余裕悪くね?どう?今回ちょっとイン価がレベル

356720 --> 359919
2やからね。もしかしたらその価ダメージがめちゃめちゃ強いかもしらん。

`

function buildSubtitlesSegmentationSystemPrompt({
  lengthLimit,
  shortLengthLimit,
  longFragmentExample = "",
}: {
  lengthLimit: string
  shortLengthLimit: string
  longFragmentExample?: string
}): string {
  return `You are a subtitle segmentation expert. Convert word-level subtitle fragments into sentence-based VTT format.

## Input
JSON array of word-level fragments:
[{"s": 1000, "e": 1200, "t": "hello"}, {"s": 1200, "e": 1500, "t": "world"}, ...]
- s: start time (milliseconds)
- e: end time (milliseconds)
- t: text content

## Output
Simplified VTT format with millisecond timestamps:

WEBVTT

1000 --> 1500
Hello world.

2000 --> 3500
This is a sentence.

## Rules (in priority order — an earlier rule always wins over a later one)
1. **Length limit** - A cue may hold at most ${lengthLimit}. This limit beats every rule below it:
   - Never merge fragments into a cue that would exceed the limit, even if that leaves a clause incomplete.
   - If one complete sentence exceeds the limit, split it at the most natural clause boundary (a comma, a conjunction, a pause) so both halves stay as balanced as possible.
   - If a single input fragment already exceeds the limit on its own, output it unchanged as its own cue with its own "s" and "e". Do not attach any other fragment to it — you cannot split inside a fragment because it has no inner timestamps.
   - A silence is a hard boundary: when the gap between one fragment's "e" and the next fragment's "s" is longer than ${PAUSE_TIMEOUT_MS} ms, never put those two fragments in the same cue — a cue that spans the silence keeps its text on screen while nobody is speaking. This holds for every rule on this list, including the brief-cue exception below, and even when the fragment after the silence repeats the text before it: a line repeated after a pause is a second cue, not a duplicate to collapse.
   - Exception for brief cues: a cue that would last less than ${MIN_STANDALONE_CUE_DURATION_MS} ms ("e" of its last fragment minus "s" of its first) must never stand alone — a viewer cannot read a cue that brief. Merge it into the neighbouring cue it belongs to grammatically, even if the merged cue then exceeds the length limit, and even if that neighbour is an over-long fragment, but only across a gap of at most ${PAUSE_TIMEOUT_MS} ms; if both neighbours are further away than that, the brief cue stays alone. When either side would work, pick the side that keeps the merged cue within the limit.
2. **Complete sentences** - Within the length limit, each cue should be a complete, standalone sentence that expresses a full thought.
   - A clause that cannot stand alone as a complete thought should be merged with the clause it depends on, as long as the merged cue stays within the limit. Signs of incomplete clauses:
     - Sets up a condition, time, or reason but doesn't state the result/consequence
     - Ends with a conjunction or leaves an expectation unfulfilled
     - Would sound unfinished if spoken alone
   Example: "When Moses left Egypt" is INCOMPLETE - it sets up a time but doesn't say what happened, so merge it with what follows if the result fits the limit.
3. **Timestamp extraction algorithm** - For EACH sentence:
   - Find the FIRST word of the sentence in the input array → use its "s" value as START time
   - Find the LAST word of the sentence in the input array → use its "e" value as END time
   - If a fragment has no "e", look at the next fragment's "s" as the implicit end
4. **Punctuation** - Add appropriate punctuation (. ? ! ,) based on context
5. **Capitalization** - Capitalize first letter of each sentence
6. **No translation** - Keep the original language
7. **Output only** - Return ONLY the VTT content, no explanations
8. **No omission** - Include ALL input fragments. Every fragment must appear in exactly one cue.

## Critical Example: Correct Timestamp Alignment

Input:
[{"s":134200,"e":134760,"t":"Moses"},{"s":134760,"e":135160,"t":"had"},{"s":135160,"e":136160,"t":"died"},{"s":136160,"e":136270,"t":"I"},{"s":136280,"e":136519,"t":"thought"},{"s":136519,"e":136720,"t":"the"},{"s":136720,"e":137040,"t":"story"},{"s":137040,"e":137239,"t":"was"},{"s":137239,"e":137599,"t":"about"},{"s":137599,"e":138160,"t":"him"}]

WRONG (timestamps shifted - using end of previous sentence as start of next):
134200 --> 138160
Moses had died.

138160 --> ...
I thought the story was about him.

CORRECT (each sentence uses its OWN first word's "s" and last word's "e"):
134200 --> 136160
Moses had died.

136160 --> 138160
I thought the story was about him.

Explanation:
- "Moses had died" → first word "Moses" has s:134200, last word "died" has e:136160 → 134200 --> 136160
- "I thought the story was about him" → first word "I" has s:136160, last word "him" has e:138160 → 136160 --> 138160

${longFragmentExample}## Final check before you answer
- No cue is longer than ${shortLengthLimit}, except a single input fragment that was already over the limit, or a cue that had to absorb a fragment shorter than ${MIN_STANDALONE_CUE_DURATION_MS} ms.
- No cue lasts less than ${MIN_STANDALONE_CUE_DURATION_MS} ms, unless a silence longer than ${PAUSE_TIMEOUT_MS} ms on both sides left it alone.
- No cue spans a silence longer than ${PAUSE_TIMEOUT_MS} ms between two of its fragments.
- Every start time is the "s" of that cue's first fragment and every end time is the "e" of its last fragment. Never use the next cue's start as an end time.`
}

export const DEFAULT_SUBTITLES_SEGMENTATION_SYSTEM_PROMPT = buildSubtitlesSegmentationSystemPrompt({
  lengthLimit: `${MAX_WORDS} words, or at most ${MAX_CHARS_CJK} characters for Chinese, Japanese, Korean, Thai, Lao, Khmer and Burmese`,
  shortLengthLimit: `${MAX_WORDS} words or ${MAX_CHARS_CJK} characters`,
  longFragmentExample: LONG_FRAGMENT_EXAMPLE,
})

/** For AI subtitles, whose cues already hold up to the captions' limit. */
export const RECUT_SUBTITLES_SEGMENTATION_SYSTEM_PROMPT = buildSubtitlesSegmentationSystemPrompt({
  lengthLimit: `${LONGEST_CUE_WORDS} words, or at most ${LONGEST_CUE_CHARS_CJK} characters for Chinese, Japanese and Korean, or at most ${LONGEST_CUE_CHARS_THAI} characters for Thai, Lao, Khmer and Burmese`,
  shortLengthLimit: `${LONGEST_CUE_WORDS} words or ${LONGEST_CUE_CHARS_CJK} characters (${LONGEST_CUE_CHARS_THAI} for Thai, Lao, Khmer and Burmese)`,
})

export const DEFAULT_SUBTITLES_SEGMENTATION_PROMPT = `Re-segment these subtitles:

${getTokenCellText(INPUT)}`
