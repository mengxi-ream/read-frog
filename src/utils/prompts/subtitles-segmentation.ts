import type { PromptPartChars } from "./prompt-parts"
import {
  DEFAULT_SUBTITLES_SEGMENTATION_PROMPT,
  DEFAULT_SUBTITLES_SEGMENTATION_SYSTEM_PROMPT,
  getTokenCellText,
  INPUT,
} from "../constants/prompt"
import { replacePromptTokens } from "./prompt-parts"

export interface SubtitlesSegmentationPromptResult {
  systemPrompt: string
  prompt: string
  diagnostics: PromptPartChars
}

export function getSubtitlesSegmentationPrompt(
  jsonContent: string,
): SubtitlesSegmentationPromptResult {
  const { text, contextChars, contentChars } = replacePromptTokens(
    DEFAULT_SUBTITLES_SEGMENTATION_PROMPT,
    [{ token: getTokenCellText(INPUT), value: jsonContent, part: "content" }],
  )
  return {
    systemPrompt: DEFAULT_SUBTITLES_SEGMENTATION_SYSTEM_PROMPT,
    prompt: text,
    diagnostics: { contextChars, contentChars },
  }
}
